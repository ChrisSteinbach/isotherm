import {
  dot,
  locateTriangle,
  normalize,
  toCartesian,
  type Point3D,
} from "spherical-delaunay";
import { computeCircumdata } from "./circumdata";
import { buildStationModel } from "./model";
import { sibsonWeights } from "./sibson";
import type { Station } from "./station";

function station(id: string, lat: number, lon: number, tempC = 0): Station {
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

/**
 * Deterministic, evenly-distributed points on the sphere (no RNG):
 * lat_k = asin(2(k+0.5)/N - 1), lon_k = 2π·k·φ⁻¹ mod 2π. `temp` assigns
 * tempC from each station's position; defaults to a constant, for tests
 * that only care about natural-neighbor sets and weights.
 */
function fibonacciSphereStations(
  count: number,
  temp: (lat: number, lon: number) => number = () => 0,
): Station[] {
  const goldenRatio = (1 + Math.sqrt(5)) / 2;
  const stations: Station[] = [];
  for (let k = 0; k < count; k++) {
    const lat = (Math.asin((2 * (k + 0.5)) / count - 1) * 180) / Math.PI;
    const lonRad = ((2 * Math.PI * k) / goldenRatio) % (2 * Math.PI);
    const lon = (lonRad * 180) / Math.PI;
    stations.push(station(`s${k}`, lat, lon, temp(lat, lon)));
  }
  return stations;
}

/**
 * A second Fibonacci-sphere sequence for query points, offset by half a
 * step (k -> k+0.5) so no query point ever coincides with a station from
 * {@link fibonacciSphereStations} (which always uses integer k).
 */
function fibonacciSphereQueryPoints(count: number): Point3D[] {
  const goldenRatio = (1 + Math.sqrt(5)) / 2;
  const points: Point3D[] = [];
  for (let k = 0; k < count; k++) {
    const kk = k + 0.5;
    const lat = (Math.asin((2 * (kk + 0.5)) / count - 1) * 180) / Math.PI;
    const lonRad = ((2 * Math.PI * kk) / goldenRatio) % (2 * Math.PI);
    const lon = (lonRad * 180) / Math.PI;
    points.push(toCartesian({ lat, lon }));
  }
  return points;
}

describe("sibsonWeights", () => {
  it("returns valid weights for every query on a 200-station Fibonacci sphere: sibson method, >=3 distinct stations, weights >=0 summing to 1", () => {
    const model = buildStationModel(fibonacciSphereStations(200));
    const cd = computeCircumdata(model.fd);
    const queries = fibonacciSphereQueryPoints(50);

    for (const p of queries) {
      const result = sibsonWeights(model.ctx, cd, p);

      expect(result).not.toBeNull();
      expect(result!.method).toBe("sibson");
      expect(result!.stations.length).toBeGreaterThanOrEqual(3);
      expect(new Set(result!.stations).size).toBe(result!.stations.length);

      let sum = 0;
      for (const w of result!.weights) {
        expect(w).toBeGreaterThanOrEqual(0);
        sum += w;
      }
      expect(Math.abs(sum - 1)).toBeLessThan(1e-9);
    }
  });

  it("matches a brute-force circumcap scan's natural-neighbor set for every query", () => {
    const model = buildStationModel(fibonacciSphereStations(200));
    const cd = computeCircumdata(model.fd);
    const queries = fibonacciSphereQueryPoints(50);
    const triangleCount = model.fd.triangleVertices.length / 3;

    for (const p of queries) {
      const result = sibsonWeights(model.ctx, cd, p);
      expect(result).not.toBeNull();

      const expected = new Set<number>();
      for (let t = 0; t < triangleCount; t++) {
        const ci = t * 3;
        const c: Point3D = [
          cd.centers[ci],
          cd.centers[ci + 1],
          cd.centers[ci + 2],
        ];
        if (Number.isFinite(cd.cosRadii[t]) && dot(c, p) > cd.cosRadii[t]) {
          const ti = t * 3;
          expected.add(model.fd.triangleVertices[ti]);
          expected.add(model.fd.triangleVertices[ti + 1]);
          expected.add(model.fd.triangleVertices[ti + 2]);
        }
      }

      expect(new Set(result!.stations)).toEqual(expected);
    }
  });

  it("always includes the containing triangle's three vertices among the natural neighbors", () => {
    const model = buildStationModel(fibonacciSphereStations(200));
    const cd = computeCircumdata(model.fd);
    const queries = fibonacciSphereQueryPoints(50);

    for (const p of queries) {
      const loc = locateTriangle(model.ctx, p);
      const result = sibsonWeights(model.ctx, cd, p);

      expect(loc).not.toBeNull();
      expect(result).not.toBeNull();
      for (const v of loc!.vertices) {
        expect(result!.stations).toContain(v);
      }
    }
  });

  describe("octahedron symmetries", () => {
    function weightsById(
      model: ReturnType<typeof buildStationModel>,
      result: { stations: number[]; weights: number[] },
    ): (id: string) => number {
      return (id: string) => {
        const idx = model.stations.findIndex((s) => s.id === id);
        const pos = result.stations.indexOf(idx);
        return pos >= 0 ? result.weights[pos] : 0;
      };
    }

    it("gives equal weight to symmetric station pairs at the midpoint between faces N-A-B and S-A-B (lat 0, lon 45)", () => {
      const model = buildStationModel(octahedron);
      const cd = computeCircumdata(model.fd);

      const result = sibsonWeights(
        model.ctx,
        cd,
        toCartesian({ lat: 0, lon: 45 }),
      );

      expect(result).not.toBeNull();
      expect(result!.method).toBe("sibson");
      const weightOf = weightsById(model, result!);
      expect(Math.abs(weightOf("A") - weightOf("B"))).toBeLessThan(1e-9);
      expect(Math.abs(weightOf("N") - weightOf("S"))).toBeLessThan(1e-9);
      expect(Math.abs(weightOf("C") - weightOf("D"))).toBeLessThan(1e-9);
    });

    it("snaps to a single station with weight 1 exactly at a station and within snap tolerance of it", () => {
      const model = buildStationModel(octahedron);
      const cd = computeCircumdata(model.fd);
      const stationA = model.stations.findIndex((s) => s.id === "A");

      const exact = sibsonWeights(
        model.ctx,
        cd,
        toCartesian({ lat: 0, lon: 0 }),
      );
      expect(exact).not.toBeNull();
      expect(exact!.method).toBe("sibson");
      expect(exact!.stations).toEqual([stationA]);
      expect(exact!.weights).toEqual([1]);

      const nearbyLat = (1e-10 * 180) / Math.PI;
      const near = sibsonWeights(
        model.ctx,
        cd,
        toCartesian({ lat: nearbyLat, lon: 0 }),
      );
      expect(near).not.toBeNull();
      expect(near!.method).toBe("sibson");
      expect(near!.stations).toEqual([stationA]);
      expect(near!.weights).toEqual([1]);
    });

    it("gives C3-symmetric weights at the (N,A,B) face centroid direction", () => {
      const model = buildStationModel(octahedron);
      const cd = computeCircumdata(model.fd);
      const n = toCartesian({ lat: 90, lon: 0 });
      const a = toCartesian({ lat: 0, lon: 0 });
      const b = toCartesian({ lat: 0, lon: 90 });
      const centroidDirection = normalize([
        n[0] + a[0] + b[0],
        n[1] + a[1] + b[1],
        n[2] + a[2] + b[2],
      ]);

      const result = sibsonWeights(model.ctx, cd, centroidDirection);

      expect(result).not.toBeNull();
      expect(result!.method).toBe("sibson");
      const weightOf = weightsById(model, result!);
      expect(Math.abs(weightOf("N") - weightOf("A"))).toBeLessThan(1e-9);
      expect(Math.abs(weightOf("A") - weightOf("B"))).toBeLessThan(1e-9);
      // If S/C/D appear at all (second cavity ring), C3 symmetry demands
      // they appear together with equal weight; weightOf defaults absent
      // stations to 0, so "all absent" also satisfies this trivially.
      expect(Math.abs(weightOf("S") - weightOf("C"))).toBeLessThan(1e-9);
      expect(Math.abs(weightOf("C") - weightOf("D"))).toBeLessThan(1e-9);
    });
  });

  it("varies smoothly along a great-circle transect: a 1e-7 rad step changes the interpolated value by less than 1e-3", () => {
    const model = buildStationModel(
      fibonacciSphereStations(
        200,
        (lat) => 40 * Math.sin((lat * Math.PI) / 180),
      ),
    );
    const cd = computeCircumdata(model.fd);
    const valueAt = (lat: number, lon: number): number => {
      const result = sibsonWeights(model.ctx, cd, toCartesian({ lat, lon }));
      expect(result).not.toBeNull();
      let value = 0;
      for (let i = 0; i < result!.stations.length; i++) {
        value += result!.weights[i] * model.stations[result!.stations[i]].tempC;
      }
      return value;
    };
    const stepDeg = (1e-7 * 180) / Math.PI;

    for (let i = 0; i < 200; i++) {
      const lat = -60 + (i / 199) * 120;
      const value = valueAt(lat, 0);
      const nearbyValue = valueAt(lat + stepDeg, 0);
      expect(Math.abs(nearbyValue - value)).toBeLessThan(1e-3);
    }
  });

  it("has much smaller second-difference curvature than plain barycentric interpolation along the same transect (the C1 vs C0 payoff)", () => {
    const model = buildStationModel(
      fibonacciSphereStations(
        200,
        (lat) => 40 * Math.sin((lat * Math.PI) / 180),
      ),
    );
    const cd = computeCircumdata(model.fd);

    const sibsonValueAt = (lat: number, lon: number): number => {
      const result = sibsonWeights(model.ctx, cd, toCartesian({ lat, lon }));
      expect(result).not.toBeNull();
      let value = 0;
      for (let i = 0; i < result!.stations.length; i++) {
        value += result!.weights[i] * model.stations[result!.stations[i]].tempC;
      }
      return value;
    };
    const barycentricValueAt = (lat: number, lon: number): number => {
      const loc = locateTriangle(model.ctx, toCartesian({ lat, lon }));
      expect(loc).not.toBeNull();
      let value = 0;
      for (let i = 0; i < 3; i++) {
        value += loc!.weights[i] * model.stations[loc!.vertices[i]].tempC;
      }
      return value;
    };

    // RMS second difference aggregated across many transects, not max on a
    // single one: a max is dominated by sampling luck on BOTH sides — sibson
    // has a genuine (correct) curvature spike near each station's cusp, and
    // barycentric's C0 kinks only register when a sample lands right at a
    // triangle edge — so single-transect maxima swing from 0.04x to 28x
    // depending on the longitude chosen. The aggregate statistic is what the
    // C1-vs-C0 claim actually predicts: less curvature almost everywhere.
    const hDeg = (1e-3 * 180) / Math.PI;
    let sibsonSumSq = 0;
    let barycentricSumSq = 0;
    let samples = 0;
    for (let lonStep = 0; lonStep < 20; lonStep++) {
      const lon = lonStep * 18;
      for (let i = 0; i < 200; i++) {
        const lat = -60 + (i / 199) * 120;
        const sibsonSecondDiff =
          sibsonValueAt(lat - hDeg, lon) -
          2 * sibsonValueAt(lat, lon) +
          sibsonValueAt(lat + hDeg, lon);
        const barycentricSecondDiff =
          barycentricValueAt(lat - hDeg, lon) -
          2 * barycentricValueAt(lat, lon) +
          barycentricValueAt(lat + hDeg, lon);
        sibsonSumSq += sibsonSecondDiff * sibsonSecondDiff;
        barycentricSumSq += barycentricSecondDiff * barycentricSecondDiff;
        samples++;
      }
    }
    const sibsonRms = Math.sqrt(sibsonSumSq / samples);
    const barycentricRms = Math.sqrt(barycentricSumSq / samples);

    expect(sibsonRms).toBeLessThan(barycentricRms / 2);
  });
});
