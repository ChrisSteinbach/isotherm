import {
  dot,
  locateTriangle,
  sphericalCircumcenter,
  type Point3D,
  type PointLocation,
  type QueryContext,
} from "spherical-delaunay";
import { vertexPoint, type Circumdata } from "./circumdata";
import { sphericalPolygonArea } from "./spherical-area";

/**
 * Sibson (natural-neighbor) interpolation weights at a query point.
 *
 * Virtually inserting p into the triangulation would destroy every triangle
 * whose circumcircle contains it (the Bowyer–Watson "cavity"); the cavity's
 * boundary vertices are p's natural neighbors, and each one's weight is the
 * fraction of spherical area its Voronoi cell loses to p's new cell. Unlike
 * plain barycentric interpolation — three fixed corners, linear within a
 * triangle but with a slope discontinuity at every edge — Sibson weights
 * vary C¹-continuously everywhere except at the stations themselves. That's
 * the fix for the visible flat shading across giant ocean triangles.
 */
export interface SibsonResult {
  /** Natural-neighbor vertex indices (station indices — StationModel.stations is already hull-order remapped). */
  stations: number[];
  /** Matching Sibson weights, each >= 0, summing to 1. */
  weights: number[];
  /** Containing triangle (warm-start token for the next query). */
  triangle: number;
  /** "sibson" normally; "fallback" = degraded to the containing triangle's barycentric weights. */
  method: "sibson" | "fallback";
}

// Squared chord distance below which p counts as sitting on a station
// (~1e-8 rad, ~6cm on Earth, far below pixel scale). Guards the degenerate
// circumcenter of a new triangle (p, station, ...) with two coincident
// corners, which the cavity construction below would otherwise hit.
const SNAP_SQ_CHORD = 1e-16;

// Cavity triangle-count safety valve: real cavities are a handful of
// triangles, so a cavity this big only happens on pathological input and
// isn't worth chasing per pixel — fall back to barycentric instead.
const MAX_CAVITY_TRIANGLES = 256;

function center(cd: Circumdata, t: number): Point3D {
  const ci = t * 3;
  return [cd.centers[ci], cd.centers[ci + 1], cd.centers[ci + 2]];
}

/** Open circumcap test: is p strictly inside triangle t's circumcircle? */
function inCircumcap(cd: Circumdata, t: number, p: Point3D): boolean {
  return (
    Number.isFinite(cd.cosRadii[t]) && dot(center(cd, t), p) > cd.cosRadii[t]
  );
}

function sqChordDistance(a: Point3D, b: Point3D): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function isNaNPoint(p: Point3D): boolean {
  return Number.isNaN(p[0]) || Number.isNaN(p[1]) || Number.isNaN(p[2]);
}

/** Local slot (0..2) of `vertex` within triangle `t`, or -1 if absent. */
function slotOf(TV: Uint32Array, t: number, vertex: number): number {
  const ti = t * 3;
  for (let s = 0; s < 3; s++) {
    if (TV[ti + s] === vertex) return s;
  }
  return -1;
}

function fallbackResult(loc: PointLocation): SibsonResult {
  return {
    stations: [...loc.vertices],
    weights: [...loc.weights],
    triangle: loc.triangle,
    method: "fallback",
  };
}

/** A directed boundary edge of the cavity: the vertex this is keyed by maps
 *  to `v`, contributed by cavity triangle `owner`'s edge slot `slot`. */
interface BoundaryEdge {
  v: number;
  owner: number;
  slot: number;
}

/**
 * Sibson interpolation weights at `p`. Returns null exactly when
 * `locateTriangle` does (p outside a patch triangulation's hull) — never
 * for a full-sphere triangulation.
 *
 * Several numerical corner cases — a pinched or oversized cavity, a NaN
 * circumcenter, the area-conservation invariant failing to close — degrade
 * the result to the containing triangle's plain barycentric weights
 * (`method: "fallback"`) rather than propagating garbage. See
 * {@link SibsonResult}.
 */
export function sibsonWeights(
  ctx: QueryContext,
  cd: Circumdata,
  p: Point3D,
  startTriangle?: number,
): SibsonResult | null {
  const loc = locateTriangle(ctx, p, startTriangle);
  if (loc === null) return null;

  const fd = ctx.fd;
  const TV = fd.triangleVertices;
  const TN = fd.triangleNeighbors;

  // Station snap: p sits within ~6cm of one of the containing triangle's
  // own corners. Left to the general path, that corner would end up on the
  // cavity boundary right next to a near-coincident query point, producing
  // a degenerate (p, v, ...) circumcenter — short-circuit before that.
  for (const v of loc.vertices) {
    if (sqChordDistance(vertexPoint(fd, v), p) < SNAP_SQ_CHORD) {
      return {
        stations: [v],
        weights: [1],
        triangle: loc.triangle,
        method: "sibson",
      };
    }
  }

  // --- Cavity BFS ---
  // The containing triangle is forced into the cavity without ever being
  // put through the incap test itself: p is inside it by construction
  // (that's what locateTriangle just established), and a triangle always
  // lies inside its own circumcap, so the test could only fail here by
  // roundoff on a razor-thin triangle. `visited` (tested, pass or fail) is
  // tracked separately from `cavity` (passed) so a non-cavity triangle
  // bordering the cavity on two sides is only ever tested once.
  const cavity = new Set<number>([loc.triangle]);
  const visited = new Set<number>([loc.triangle]);
  const queue = [loc.triangle];
  for (let qi = 0; qi < queue.length; qi++) {
    const t = queue[qi];
    for (let k = 0; k < 3; k++) {
      const n = TN[t * 3 + k];
      if (visited.has(n)) continue;
      visited.add(n);
      if (inCircumcap(cd, n, p)) {
        cavity.add(n);
        queue.push(n);
        if (cavity.size > MAX_CAVITY_TRIANGLES) return fallbackResult(loc);
      }
    }
  }

  // --- Boundary chain ---
  // For every cavity triangle's edge whose neighbor is NOT in the cavity,
  // record the directed edge (tail -> head) in triangleVertices' winding
  // order. Cavity triangles wind CCW as viewed from outside the sphere, so
  // these directed edges chain tail-to-head into a loop that runs CCW
  // around p — the boundary of p's new Voronoi cell, and p's natural
  // neighbors, in order.
  const next = new Map<number, BoundaryEdge>();
  for (const ct of cavity) {
    for (let k = 0; k < 3; k++) {
      const n = TN[ct * 3 + k];
      if (cavity.has(n)) continue;
      const u = TV[ct * 3 + k];
      // Two outgoing boundary edges from the same vertex means the cavity
      // pinches at that vertex — not the simple topological disk the rest
      // of this function assumes.
      if (next.has(u)) return fallbackResult(loc);
      next.set(u, { v: TV[ct * 3 + ((k + 1) % 3)], owner: ct, slot: k });
    }
  }
  if (next.size === 0) return fallbackResult(loc);

  const boundaryEdgeCount = next.size;
  const startVertex = next.keys().next().value!;
  const ring: number[] = [];
  const owners: number[] = [];
  const slots: number[] = [];
  const seen = new Set<number>();
  let cur = startVertex;
  while (!seen.has(cur)) {
    const edge = next.get(cur);
    if (edge === undefined) return fallbackResult(loc); // dead end: chain doesn't close
    seen.add(cur);
    ring.push(cur);
    owners.push(edge.owner);
    slots.push(edge.slot);
    cur = edge.v;
  }
  // A well-formed cavity boundary is a single simple loop touching every
  // boundary edge exactly once. Closing early — back to some vertex other
  // than the start, or short of the full edge count — means multiple
  // disjoint loops, a topology this function doesn't handle.
  if (cur !== startVertex || ring.length !== boundaryEdgeCount) {
    return fallbackResult(loc);
  }
  const m = ring.length;

  // --- New-cell corners ---
  // newCC[i] is the Voronoi vertex shared by p's new cell and the cells of
  // ring[i] and ring[i+1]: the circumcenter of the new triangle
  // (p, ring[i], ring[i+1]). That triple winds CCW from outside for the
  // same reason hull faces do (p is standing in for everything beyond the
  // cavity), so sphericalCircumcenter's centroid-side sign convention lands
  // on the outward/empty-circumcap side automatically — the same identity
  // Circumdata relies on for hull triangles.
  const newCC: Point3D[] = [];
  for (let i = 0; i < m; i++) {
    const cc = sphericalCircumcenter(
      p,
      vertexPoint(fd, ring[i]),
      vertexPoint(fd, ring[(i + 1) % m]),
    );
    if (isNaNPoint(cc)) return fallbackResult(loc);
    newCC.push(cc);
  }

  // --- Stolen area per natural neighbor ---
  // For neighbor q = ring[i], pivot around q through the cavity from the
  // triangle owning q's incoming boundary edge to the one owning its
  // outgoing boundary edge, collecting old circumcenters in visit order.
  // That chain of old corners, capped by the two new corners either side of
  // q, bounds exactly the piece of q's old Voronoi cell that falls inside
  // the cavity — the area q loses to p's new cell.
  const area: number[] = [];
  for (let i = 0; i < m; i++) {
    const prevEdge = (i - 1 + m) % m;
    const tPrev = owners[prevEdge];
    const kPrev = slots[prevEdge];
    const tNext = owners[i];
    const q = ring[i];

    const poly: Point3D[] = [newCC[prevEdge]];
    let prev = TN[tPrev * 3 + kPrev]; // non-cavity triangle across the entry boundary edge
    let t = tPrev;
    let reachedNext = false;
    for (let steps = 0; steps <= cavity.size; steps++) {
      poly.push(center(cd, t));
      if (t === tNext) {
        reachedNext = true;
        break;
      }
      const j = slotOf(TV, t, q);
      if (j < 0) return fallbackResult(loc); // internal inconsistency
      const nA = TN[t * 3 + j]; // across edge (q -> next vertex of t)
      const nB = TN[t * 3 + ((j + 2) % 3)]; // across edge (prev vertex of t -> q)
      const nxt = nA === prev ? nB : nA; // pivot away from the triangle just left
      if (!cavity.has(nxt)) return fallbackResult(loc);
      prev = t;
      t = nxt;
    }
    if (!reachedNext) return fallbackResult(loc);
    poly.push(newCC[i]);

    // Built in this order, poly winds CW: the pivot starts from the edge
    // INTO q (prevEdge's far side) and walks toward the edge OUT of q,
    // which is the opposite rotational sense from the ring's own CCW
    // order. (Checked directly: for a single-triangle fan, where T_prev ===
    // T_next and there's no pivoting to second-guess, poly reduces to
    // exactly [newCC[prevEdge], center(T_prev), newCC[i]], and plugging in
    // coordinates for a station q with two ring neighbors and an inserted
    // p gives a negative shoelace area for that order.) Reverse so the
    // winding matches sphericalPolygonArea's CCW-positive convention.
    poly.reverse();
    area.push(sphericalPolygonArea(poly));
  }

  // --- Invariant + weights ---
  // The stolen areas must exactly tile p's new cell — the runtime
  // correctness net for sliver-triangle numerics. Every comparison below
  // is written so a stray NaN (from a degenerate forced-in seed triangle)
  // fails it: a direct comparison against NaN is always false, so negating
  // the "looks fine" comparison turns "didn't clear the guard" back into
  // "fails the guard" instead of silently passing.
  const newCellArea = sphericalPolygonArea(newCC);
  if (!(newCellArea > 0)) return fallbackResult(loc);
  for (const a of area) {
    if (!(a >= -1e-12)) return fallbackResult(loc);
  }
  const areaSum = area.reduce((sum, a) => sum + a, 0);
  const tolerance = Math.max(1e-12, 1e-6 * newCellArea);
  if (!(Math.abs(areaSum - newCellArea) <= tolerance)) {
    return fallbackResult(loc);
  }

  const clamped = area.map((a) => Math.max(a, 0));
  const clampedSum = clamped.reduce((sum, a) => sum + a, 0);
  // areaSum ≈ newCellArea > 0 does not quite prove clampedSum > 0 when the
  // new cell itself is vanishingly small (sub-tolerance); keep the division
  // fail-closed like everything above.
  if (!(clampedSum > 0)) return fallbackResult(loc);
  const weights = clamped.map((a) => a / clampedSum);

  return { stations: ring, weights, triangle: loc.triangle, method: "sibson" };
}
