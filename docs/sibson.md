# Sibson (natural-neighbor) interpolation

M4: a smoother alternative to plain barycentric interpolation
(`temperatureAt`), exposed as `sibsonTemperatureAt` and the underlying
`sibsonWeights(ctx, cd, p)` in `src/sibson.ts`.

## Why

Barycentric interpolation is linear within a triangle but has a slope
discontinuity at every triangle edge — invisible over dense continental
station networks, but visible as flat-shaded facets across the giant, skinny
triangles that show up wherever the METAR network is sparse (mid-ocean).
Sibson weights vary continuously in value _and_ first derivative everywhere
except exactly at a station, which fixes that.

## The algorithm

Virtually insert query point `p` into the triangulation. The triangles whose
circumcircles contain `p` — the Bowyer–Watson "cavity" — are exactly the
ones that would be destroyed by the insertion:

1. **Locate** `p`'s containing triangle and force it into the cavity
   unconditionally — it contains `p`, so it's inside its own circumcap by
   construction, roundoff notwithstanding.
2. **Grow the cavity** by BFS over `triangleNeighbors`, adding any neighbor
   whose circumcap contains `p` (`dot(center, p) > cosRadius`).
3. **Walk the boundary.** Every cavity-triangle edge whose neighbor lies
   outside the cavity is a boundary edge; chained tail-to-head these trace a
   single CCW loop around `p` — its vertices are `p`'s natural neighbors, in
   order.
4. **Place the new Voronoi corners.** Each adjacent boundary pair
   `(Bᵢ, Bᵢ₊₁)` gets a new corner at `sphericalCircumcenter(p, Bᵢ, Bᵢ₊₁)`,
   where the three new cells (of `p`, `Bᵢ`, `Bᵢ₊₁`) meet.
5. **Measure what each neighbor loses.** For neighbor `q`, pivot around it
   through the cavity (via `triangleNeighbors`, not the library's
   `vertexNeighbors` — see below), collecting the _old_ circumcenters of its
   cavity-side triangles in order. Capped by the two new corners either side
   of `q`, that polygon is what `q`'s old Voronoi cell loses to `p`'s new
   one. Its spherical area, normalized by the sum over all neighbors, is
   `q`'s Sibson weight.

## In-circumcap is a plane-side test

`Circumdata.centers[t]` is triangle `t`'s circumcenter — by construction the
unit normal of the plane through its three vertices — and `cosRadii[t]` is
that plane's signed offset from the origin. So `dot(center, q) > cosRadius`
isn't just "q is inside the circumcircle": it's the same plane-orientation
identity `orient3D` uses to classify points during convex hull construction.
That's the whole reason lifting points onto a sphere and taking their convex
hull produces a Delaunay triangulation in the first place — no separate
paraboloid lifting map needed, unlike the planar case.

## Why circumdata is recomputed here, not read off the library

Serialization intentionally drops circumcenters (see `serialization.ts`) —
nearest-neighbor and point-location queries never need them. Sibson does,
once per triangle, so `circumdata.ts` recomputes them from the flat
vertex/triangle arrays and caches the result on `StationModel`. That
recompute is the real argument for a library-side `Circumdata`-shaped
accessor: every non-trivial consumer of point location eventually wants it.

## The area-conservation guard

Per-neighbor stolen areas must sum to exactly `p`'s new cell area — they
tile it by construction. Checking that at runtime is the correctness net
for sliver-triangle numerics: nearly-degenerate cavity triangles can produce
near-zero or slightly negative areas from roundoff, and rather than bounding
every intermediate computation's error in advance, one guard at the end
catches all of them and degrades to plain barycentric weights instead of
returning something quietly wrong. Across a full 1440×720 render of real
METAR data, the guards (this one plus the structural cavity checks — the
fallback counter doesn't distinguish) degraded 2 of 1,036,800 pixels — a
pathological long tail, not a common case.

## A pivot-direction trap

The natural way to write the "collect old circumcenters around `q`" pivot
produces the wedge polygon wound the _wrong_ way — clockwise instead of the
CCW `sphericalPolygonArea` treats as positive. Nothing guards against this
by construction: areas come out negative but otherwise well-formed, and the
sign flip shows up only as every single query degrading to fallback, not as
a crash. Fixed with one `poly.reverse()` before measuring area; see the
comment at that call site in `sibson.ts` for the coordinate-level check
that pinned down the direction.
