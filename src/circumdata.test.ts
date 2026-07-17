import { dot, type FlatDelaunay, type Point3D } from "spherical-delaunay";
import { computeCircumdata, type Circumdata } from "./circumdata";
import { buildStationModel } from "./model";
import type { Station } from "./station";

function station(id: string, lat: number, lon: number, tempC = 15): Station {
  return { id, lat, lon, tempC, obsTime: "2026-07-17T12:00:00Z" };
}

// Octahedral station layout: 6 vertices, 8 triangles, covers the sphere.
const octahedron = [
  station("N", 90, 0),
  station("S", -90, 0),
  station("A", 0, 0),
  station("B", 0, 90),
  station("C", 0, 180),
  station("D", 0, -90),
];

function vertexPoint(fd: FlatDelaunay, vertex: number): Point3D {
  const vi = vertex * 3;
  return [
    fd.vertexPoints[vi],
    fd.vertexPoints[vi + 1],
    fd.vertexPoints[vi + 2],
  ];
}

function triangleVertexPoints(
  fd: FlatDelaunay,
  triangle: number,
): [Point3D, Point3D, Point3D] {
  const ti = triangle * 3;
  return [
    vertexPoint(fd, fd.triangleVertices[ti]),
    vertexPoint(fd, fd.triangleVertices[ti + 1]),
    vertexPoint(fd, fd.triangleVertices[ti + 2]),
  ];
}

function center(data: Circumdata, triangle: number): Point3D {
  const ci = triangle * 3;
  return [data.centers[ci], data.centers[ci + 1], data.centers[ci + 2]];
}

/**
 * Deterministic, evenly-distributed points on the sphere (no RNG):
 * lat_k = asin(2(k+0.5)/N - 1), lon_k = 2π·k·φ⁻¹ mod 2π.
 */
function fibonacciSphereStations(count: number): Station[] {
  const goldenRatio = (1 + Math.sqrt(5)) / 2;
  const stations: Station[] = [];
  for (let k = 0; k < count; k++) {
    const lat = (Math.asin((2 * (k + 0.5)) / count - 1) * 180) / Math.PI;
    const lonRad = ((2 * Math.PI * k) / goldenRatio) % (2 * Math.PI);
    const lon = (lonRad * 180) / Math.PI;
    stations.push(station(`s${k}`, lat, lon, k));
  }
  return stations;
}

describe("computeCircumdata", () => {
  it("gives each octahedron triangle's circumcenter equidistant (to 1e-12) from its three vertices", () => {
    const model = buildStationModel(octahedron);
    const data = computeCircumdata(model.fd);
    const triangleCount = model.fd.triangleVertices.length / 3;
    expect(triangleCount).toBe(8);

    for (let t = 0; t < triangleCount; t++) {
      const cc = center(data, t);
      const [a, b, c] = triangleVertexPoints(model.fd, t);
      for (const v of [a, b, c]) {
        expect(Math.abs(dot(cc, v) - data.cosRadii[t])).toBeLessThan(1e-12);
      }
    }
  });

  it("places every octahedron circumcenter on the outward side of its triangle (same side as the centroid)", () => {
    const model = buildStationModel(octahedron);
    const data = computeCircumdata(model.fd);
    const triangleCount = model.fd.triangleVertices.length / 3;

    for (let t = 0; t < triangleCount; t++) {
      const cc = center(data, t);
      const [a, b, c] = triangleVertexPoints(model.fd, t);
      const centroid: Point3D = [
        a[0] + b[0] + c[0],
        a[1] + b[1] + c[1],
        a[2] + b[2] + c[2],
      ];
      expect(dot(cc, centroid)).toBeGreaterThan(0);
    }
  });

  it("gives every octahedron circumcenter unit length", () => {
    const model = buildStationModel(octahedron);
    const data = computeCircumdata(model.fd);
    const triangleCount = model.fd.triangleVertices.length / 3;

    for (let t = 0; t < triangleCount; t++) {
      const cc = center(data, t);
      expect(Math.abs(Math.sqrt(dot(cc, cc)) - 1)).toBeLessThan(1e-9);
    }
  });

  it("keeps every triangle's circumcap empty of all other vertices, on a 100-station Fibonacci sphere (the Delaunay property)", () => {
    const model = buildStationModel(fibonacciSphereStations(100));
    const data = computeCircumdata(model.fd);
    const triangleCount = model.fd.triangleVertices.length / 3;
    const vertexCount = model.stations.length;

    for (let t = 0; t < triangleCount; t++) {
      const ti = t * 3;
      const inTriangle = new Set([
        model.fd.triangleVertices[ti],
        model.fd.triangleVertices[ti + 1],
        model.fd.triangleVertices[ti + 2],
      ]);
      const cc = center(data, t);
      const cosRadius = data.cosRadii[t];

      for (let v = 0; v < vertexCount; v++) {
        if (inTriangle.has(v)) continue;
        expect(dot(cc, vertexPoint(model.fd, v))).toBeLessThan(
          cosRadius + 1e-12,
        );
      }
    }
  });
});
