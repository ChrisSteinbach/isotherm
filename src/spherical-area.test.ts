import { cross, dot, toCartesian, type Point3D } from "spherical-delaunay";
import { sphericalPolygonArea, sphericalTriangleArea } from "./spherical-area";

// Right-angle octant triangle: X, Y, N are mutually orthogonal unit vectors,
// so (X, Y, N) bounds exactly one octant of the sphere (area = 4π/8 = π/2).
const X: Point3D = [1, 0, 0];
const Y: Point3D = [0, 1, 0];
const N: Point3D = [0, 0, 1];

describe("sphericalTriangleArea", () => {
  it("gives exactly one octant (π/2) for the mutually orthogonal X, Y, N triangle", () => {
    const area = sphericalTriangleArea(X, Y, N);

    expect(area).toBeCloseTo(Math.PI / 2, 12);
  });

  it("flips sign when the last two vertices are swapped (orientation reversal)", () => {
    const area = sphericalTriangleArea(X, Y, N);
    const reversed = sphericalTriangleArea(X, N, Y);

    expect(reversed).toBe(-area);
  });

  it("approximates the flat chord-triangle area for a tiny triangle near the pole", () => {
    const lat0 = 89.9;
    const lon0 = 10;
    const deltaDeg = (1e-6 * 180) / Math.PI; // ~1e-6 rad angular step

    const a = toCartesian({ lat: lat0, lon: lon0 });
    const b = toCartesian({ lat: lat0 + deltaDeg, lon: lon0 });
    const c = toCartesian({ lat: lat0, lon: lon0 + deltaDeg });

    const sphericalArea = sphericalTriangleArea(a, b, c);

    // Flat (chord) triangle area, signed via projection onto `a` — the same
    // reference the Van Oosterom–Strackee numerator reduces to in the limit
    // of a vanishingly small triangle.
    const ab: Point3D = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac: Point3D = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const flatArea = 0.5 * dot(cross(ab, ac), a);

    const relativeError =
      Math.abs(sphericalArea - flatArea) / Math.abs(flatArea);
    expect(relativeError).toBeLessThan(1e-6);
  });
});

describe("sphericalPolygonArea", () => {
  // Square at 45°N, CCW as viewed from above the north pole (lon increasing
  // 0 -> 90 -> 180 -> 270 winds CCW around +z).
  const square: Point3D[] = [0, 90, 180, 270].map((lon) =>
    toCartesian({ lat: 45, lon }),
  );

  it("agrees with an independent fan decomposition to the north pole, and is positive", () => {
    const fanFromFirstVertex = sphericalPolygonArea(square);

    let fanFromPole = 0;
    for (let i = 0; i < square.length; i++) {
      const next = square[(i + 1) % square.length];
      fanFromPole += sphericalTriangleArea(N, square[i], next);
    }

    expect(Math.abs(fanFromFirstVertex - fanFromPole)).toBeLessThan(1e-12);
    expect(fanFromFirstVertex).toBeGreaterThan(0);
  });

  it("is unaffected by a duplicated consecutive vertex", () => {
    const withDuplicate = [
      square[0],
      square[1],
      square[1],
      square[2],
      square[3],
    ];

    const area = sphericalPolygonArea(square);
    const areaWithDuplicate = sphericalPolygonArea(withDuplicate);

    expect(Math.abs(areaWithDuplicate - area)).toBeLessThan(1e-12);
  });
});
