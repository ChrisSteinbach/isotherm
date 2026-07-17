import {
  dot,
  normalize,
  sideOfGreatCircle,
  toCartesian,
  type FlatDelaunay,
  type Point3D,
} from "spherical-delaunay";
import { buildStationModel } from "./model";
import { locateByScan, locatePoint } from "./locate";
import type { Station } from "./station";

function station(id: string, lat: number, lon: number, tempC: number): Station {
  return { id, lat, lon, tempC, obsTime: "2026-07-17T12:00:00Z" };
}

// Octahedral station layout: 6 vertices, 8 triangles, covers the sphere.
const octahedron = [
  station("N", 90, 0, 0),
  station("S", -90, 0, 40),
  station("A", 0, 0, 10),
  station("B", 0, 90, 20),
  station("C", 0, 180, 30),
  station("D", 0, -90, 25),
];

function vertexPoint(fd: FlatDelaunay, vertex: number): Point3D {
  const vi = vertex * 3;
  return [
    fd.vertexPoints[vi],
    fd.vertexPoints[vi + 1],
    fd.vertexPoints[vi + 2],
  ];
}

function minSideOfTriangle(
  fd: FlatDelaunay,
  vertices: [number, number, number],
  p: Point3D,
): number {
  const v0 = vertexPoint(fd, vertices[0]);
  const v1 = vertexPoint(fd, vertices[1]);
  const v2 = vertexPoint(fd, vertices[2]);
  return Math.min(
    sideOfGreatCircle(v0, v1, p),
    sideOfGreatCircle(v1, v2, p),
    sideOfGreatCircle(v2, v0, p),
  );
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform random point on the sphere, in degrees. */
function randomLatLon(rand: () => number): { lat: number; lon: number } {
  const u = rand();
  const v = rand();
  return {
    lat: (Math.asin(2 * u - 1) * 180) / Math.PI,
    lon: 360 * v - 180,
  };
}

describe("locatePoint", () => {
  it("finds all-positive weights summing to 1 at a face-interior point", () => {
    const model = buildStationModel(octahedron);
    const p = toCartesian({ lat: 30, lon: 30 });

    const loc = locatePoint(model.ctx, p);

    const sum = loc.weights[0] + loc.weights[1] + loc.weights[2];
    expect(Math.abs(sum - 1)).toBeLessThan(1e-12);
    expect(loc.weights[0]).toBeGreaterThan(0);
    expect(loc.weights[1]).toBeGreaterThan(0);
    expect(loc.weights[2]).toBeGreaterThan(0);

    const expectedVertices = ["N", "A", "B"]
      .map((id) => model.stations.findIndex((s) => s.id === id))
      .sort((a, b) => a - b);
    expect([...loc.vertices].sort((a, b) => a - b)).toEqual(expectedVertices);
  });

  it("assigns weight ~1 to the vertex when located exactly on a station", () => {
    const model = buildStationModel(octahedron);
    const aIndex = model.stations.findIndex((s) => s.id === "A");
    const p = toCartesian({ lat: 0, lon: 0 });

    const loc = locatePoint(model.ctx, p);

    const aPos = loc.vertices.indexOf(aIndex);
    expect(aPos).toBeGreaterThanOrEqual(0);
    loc.weights.forEach((w, i) => {
      const expected = i === aPos ? 1 : 0;
      expect(Math.abs(w - expected)).toBeLessThan(1e-9);
    });
  });

  it("splits weight 50/50 between two stations at their edge midpoint", () => {
    const model = buildStationModel(octahedron);
    const aIndex = model.stations.findIndex((s) => s.id === "A");
    const bIndex = model.stations.findIndex((s) => s.id === "B");
    const p = toCartesian({ lat: 0, lon: 45 });

    const loc = locatePoint(model.ctx, p);

    const aPos = loc.vertices.indexOf(aIndex);
    const bPos = loc.vertices.indexOf(bIndex);
    expect(aPos).toBeGreaterThanOrEqual(0);
    expect(bPos).toBeGreaterThanOrEqual(0);
    const thirdPos = 3 - aPos - bPos; // indices are a permutation of {0,1,2}

    expect(Math.abs(loc.weights[aPos] - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(loc.weights[bPos] - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(loc.weights[thirdPos])).toBeLessThan(1e-9);
  });

  it("reconstructs the query direction from weighted vertices on random data", () => {
    const stationRand = mulberry32(42);
    const stations = Array.from({ length: 60 }, (_, i) => {
      const { lat, lon } = randomLatLon(stationRand);
      return station(`s${i}`, lat, lon, 0);
    });
    const model = buildStationModel(stations);
    const queryRand = mulberry32(1234);

    for (let i = 0; i < 300; i++) {
      const { lat, lon } = randomLatLon(queryRand);
      const p = toCartesian({ lat, lon });

      const loc = locatePoint(model.ctx, p);

      const sum = loc.weights[0] + loc.weights[1] + loc.weights[2];
      expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
      for (const w of loc.weights) {
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
      }

      const v0 = vertexPoint(model.fd, loc.vertices[0]);
      const v1 = vertexPoint(model.fd, loc.vertices[1]);
      const v2 = vertexPoint(model.fd, loc.vertices[2]);
      const combo: Point3D = [
        loc.weights[0] * v0[0] +
          loc.weights[1] * v1[0] +
          loc.weights[2] * v2[0],
        loc.weights[0] * v0[1] +
          loc.weights[1] * v1[1] +
          loc.weights[2] * v2[1],
        loc.weights[0] * v0[2] +
          loc.weights[1] * v1[2] +
          loc.weights[2] * v2[2],
      ];
      expect(dot(normalize(combo), p)).toBeGreaterThan(1 - 1e-9);
    }
  });

  it("agrees with the brute-force oracle, or lands on an equally valid edge-adjacent triangle", () => {
    const stationRand = mulberry32(42);
    const stations = Array.from({ length: 60 }, (_, i) => {
      const { lat, lon } = randomLatLon(stationRand);
      return station(`s${i}`, lat, lon, 0);
    });
    const model = buildStationModel(stations);
    const queryRand = mulberry32(1234);

    for (let i = 0; i < 300; i++) {
      const { lat, lon } = randomLatLon(queryRand);
      const p = toCartesian({ lat, lon });

      const walked = locatePoint(model.ctx, p);
      const oracle = locateByScan(model.fd, p);

      const sameTriangle = walked.triangle === oracle.triangle;
      const walkedMinSide = minSideOfTriangle(model.fd, walked.vertices, p);
      expect(sameTriangle || walkedMinSide >= -1e-12).toBe(true);
    }
  });

  it("gives the same result from a nearby startTriangle hint as with no hint", () => {
    const model = buildStationModel(octahedron);
    const first = locatePoint(model.ctx, toCartesian({ lat: 30, lon: 30 }));
    const p2 = toCartesian({ lat: 30.5, lon: 30 });

    const hinted = locatePoint(model.ctx, p2, first.triangle);
    const unhinted = locatePoint(model.ctx, p2);

    expect(hinted.triangle).toBe(unhinted.triangle);
    expect(hinted.weights).toEqual(unhinted.weights);
  });

  it("still converges to the oracle's triangle from a deliberately far startTriangle hint", () => {
    const model = buildStationModel(octahedron);
    const t0Vertices = [0, 1, 2].map((i) => model.fd.triangleVertices[i]);
    const corners = t0Vertices.map((v) => vertexPoint(model.fd, v));
    const centroid: Point3D = [
      corners[0][0] + corners[1][0] + corners[2][0],
      corners[0][1] + corners[1][1] + corners[2][1],
      corners[0][2] + corners[1][2] + corners[2][2],
    ];
    const antipodal = normalize([-centroid[0], -centroid[1], -centroid[2]]);

    const result = locatePoint(model.ctx, antipodal, 0);
    const oracle = locateByScan(model.fd, antipodal);

    expect(result.triangle).toBe(oracle.triangle);
  });
});
