import {
  dot,
  sphericalCircumcenter,
  type FlatDelaunay,
  type Point3D,
} from "spherical-delaunay";

/** Per-triangle circumcircle data recomputed from flat vertex positions. */
export interface Circumdata {
  /** Unit circumcenter per triangle, [x0,y0,z0, x1,y1,z1, ...] (3 per triangle). */
  centers: Float64Array;
  /** cos(circumradius) per triangle: dot(center, vertex). The spherical cap
   *  {q : dot(center, q) > cosRadius[t]} is the OPEN circumcap of triangle t —
   *  for a Delaunay triangulation it contains no vertices. Degenerate triangles
   *  (NaN circumcenter) get cosRadius = +Infinity so the cap is empty. */
  cosRadii: Float64Array;
}

/** Cartesian coordinates of vertex `vertex` in `fd`. */
export function vertexPoint(fd: FlatDelaunay, vertex: number): Point3D {
  const vi = vertex * 3;
  return [
    fd.vertexPoints[vi],
    fd.vertexPoints[vi + 1],
    fd.vertexPoints[vi + 2],
  ];
}

function isNaNPoint(p: Point3D): boolean {
  return Number.isNaN(p[0]) || Number.isNaN(p[1]) || Number.isNaN(p[2]);
}

/** Per-triangle circumcircle data recomputed from `fd`'s flat vertex/triangle
 * arrays. Serialization intentionally drops circumcenters, so a consumer
 * working from flat triangulation data must recompute them once here and
 * cache the result. */
export function computeCircumdata(fd: FlatDelaunay): Circumdata {
  const triangleCount = fd.triangleVertices.length / 3;
  const centers = new Float64Array(triangleCount * 3);
  const cosRadii = new Float64Array(triangleCount);

  for (let t = 0; t < triangleCount; t++) {
    const ti = t * 3;
    const a = vertexPoint(fd, fd.triangleVertices[ti]);
    const b = vertexPoint(fd, fd.triangleVertices[ti + 1]);
    const c = vertexPoint(fd, fd.triangleVertices[ti + 2]);

    const cc = sphericalCircumcenter(a, b, c);

    if (isNaNPoint(cc)) {
      centers[ti] = NaN;
      centers[ti + 1] = NaN;
      centers[ti + 2] = NaN;
      cosRadii[t] = Infinity;
      continue;
    }

    centers[ti] = cc[0];
    centers[ti + 1] = cc[1];
    centers[ti + 2] = cc[2];
    // The three dots differ only by roundoff; max is the conservative choice
    // (slightly smaller cap).
    cosRadii[t] = Math.max(dot(cc, a), dot(cc, b), dot(cc, c));
  }

  return { centers, cosRadii };
}
