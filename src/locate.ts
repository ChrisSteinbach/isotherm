import {
  findNearestVertices,
  sideOfGreatCircle,
  type FlatDelaunay,
  type Point3D,
  type QueryContext,
} from "spherical-delaunay";

/**
 * Absolute containment tolerance. Side values (dot(cross(a, b), p)) scale
 * with triangle size — roughly 0.5 for giant ocean triangles down to ~1e-9
 * for dense station clusters — so this only needs to absorb floating-point
 * roundoff for points on or near an edge; genuine non-containment is orders
 * of magnitude larger.
 */
const EPS = 1e-14;

/** A point located within a triangulation. */
export interface PointLocation {
  /** Containing triangle index. */
  triangle: number;
  /** The triangle's vertex indices, in triangleVertices order. */
  vertices: [number, number, number];
  /** Barycentric weights ≥ 0 summing to 1, aligned with `vertices`. */
  weights: [number, number, number];
}

function triangleVertexIndices(
  fd: FlatDelaunay,
  triangle: number,
): [number, number, number] {
  const ti = triangle * 3;
  return [
    fd.triangleVertices[ti],
    fd.triangleVertices[ti + 1],
    fd.triangleVertices[ti + 2],
  ];
}

function vertexPoint(fd: FlatDelaunay, vertex: number): Point3D {
  const vi = vertex * 3;
  return [
    fd.vertexPoints[vi],
    fd.vertexPoints[vi + 1],
    fd.vertexPoints[vi + 2],
  ];
}

/**
 * Signed side of `p` against each of the triangle's 3 CCW edges:
 * sides[i] = sideOfGreatCircle(vertices[i], vertices[(i+1)%3], p).
 * Negative means `p` is outside the triangle across that edge.
 */
function edgeSides(
  fd: FlatDelaunay,
  vertices: [number, number, number],
  p: Point3D,
): [number, number, number] {
  const v0 = vertexPoint(fd, vertices[0]);
  const v1 = vertexPoint(fd, vertices[1]);
  const v2 = vertexPoint(fd, vertices[2]);
  return [
    sideOfGreatCircle(v0, v1, p),
    sideOfGreatCircle(v1, v2, p),
    sideOfGreatCircle(v2, v0, p),
  ];
}

/**
 * Barycentric weights from a triangle's edge sides: vertex i's raw weight
 * is the side value of its OPPOSITE edge (the one not touching it), clamped
 * to ≥ 0 and normalized to sum to 1.
 */
function weightsFromSides(
  sides: [number, number, number],
): [number, number, number] {
  const raw: [number, number, number] = [
    Math.max(sides[1], 0),
    Math.max(sides[2], 0),
    Math.max(sides[0], 0),
  ];
  const sum = raw[0] + raw[1] + raw[2];
  return [raw[0] / sum, raw[1] / sum, raw[2] / sum];
}

function buildLocation(
  triangle: number,
  vertices: [number, number, number],
  sides: [number, number, number],
): PointLocation {
  return { triangle, vertices, weights: weightsFromSides(sides) };
}

/**
 * Greedy triangle walk from a start hint (or the nearest vertex's incident
 * triangle). Steps toward the most-negative edge side each iteration, which
 * converges faster and avoids cycling compared to crossing the first
 * negative edge found. Falls back to `locateByScan` if the walk fails to
 * terminate within the triangle count (shouldn't happen on clean,
 * full-sphere-coverage data).
 */
export function locatePoint(
  ctx: QueryContext,
  p: Point3D,
  startTriangle?: number,
): PointLocation {
  const { fd } = ctx;
  const triangleCount = fd.triangleVertices.length / 3;
  let triangle =
    startTriangle ??
    fd.vertexTriangles[findNearestVertices(ctx, p, 1).nearestVertex];

  for (let step = 0; step < triangleCount; step++) {
    const vertices = triangleVertexIndices(fd, triangle);
    const sides = edgeSides(fd, vertices, p);

    let worst = 0;
    for (let i = 1; i < 3; i++) {
      if (sides[i] < sides[worst]) worst = i;
    }

    if (sides[worst] >= -EPS) {
      return buildLocation(triangle, vertices, sides);
    }

    triangle = fd.triangleNeighbors[triangle * 3 + worst];
  }

  return locateByScan(fd, p);
}

/**
 * Brute-force oracle: scan all triangles and pick the one maximizing
 * min(s0, s1, s2). With full-sphere coverage that maximum is ≥ 0 up to
 * roundoff, so this always finds the true containing triangle (or an
 * equally valid edge-adjacent one when `p` lies exactly on a shared edge).
 */
export function locateByScan(fd: FlatDelaunay, p: Point3D): PointLocation {
  const triangleCount = fd.triangleVertices.length / 3;

  let bestTriangle = 0;
  let bestVertices = triangleVertexIndices(fd, 0);
  let bestSides = edgeSides(fd, bestVertices, p);
  let bestMinSide = Math.min(bestSides[0], bestSides[1], bestSides[2]);

  for (let triangle = 1; triangle < triangleCount; triangle++) {
    const vertices = triangleVertexIndices(fd, triangle);
    const sides = edgeSides(fd, vertices, p);
    const minSide = Math.min(sides[0], sides[1], sides[2]);
    if (minSide > bestMinSide) {
      bestTriangle = triangle;
      bestVertices = vertices;
      bestSides = sides;
      bestMinSide = minSide;
    }
  }

  return buildLocation(bestTriangle, bestVertices, bestSides);
}
