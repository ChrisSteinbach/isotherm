import { locateTriangle, toCartesian } from "spherical-delaunay";
import { buildStationModel } from "./model";
import { sibsonTemperatureAt, temperatureAt } from "./interpolate";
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

describe("temperatureAt", () => {
  it("returns the station's own temperature exactly at its location", () => {
    const model = buildStationModel(octahedron);

    const sample = temperatureAt(model, { lat: 0, lon: 0 }); // station A

    expect(Math.abs(sample.tempC - 10)).toBeLessThan(1e-9);
  });

  it("returns the mean of two stations' temperatures at their edge midpoint", () => {
    const model = buildStationModel(octahedron);

    const sample = temperatureAt(model, { lat: 0, lon: 45 }); // between A (10) and B (20)

    expect(Math.abs(sample.tempC - 15)).toBeLessThan(1e-6);
  });

  it("interpolates strictly between the corner temperatures at a face-interior point", () => {
    const model = buildStationModel(octahedron);

    const sample = temperatureAt(model, { lat: 30, lon: 30 }); // inside the N/A/B face

    const cornerTemps = sample.stations.map((s) => s.tempC);
    expect(sample.tempC).toBeGreaterThan(Math.min(...cornerTemps));
    expect(sample.tempC).toBeLessThan(Math.max(...cornerTemps));
  });

  it("returns corner stations and weights aligned with the underlying triangle", () => {
    const model = buildStationModel(octahedron);
    const loc = { lat: 30, lon: 30 };

    const sample = temperatureAt(model, loc);
    const expected = locateTriangle(model.ctx, toCartesian(loc));

    expect(expected).not.toBeNull();
    expect(sample.triangle).toBe(expected!.triangle);
    expect(sample.weights).toEqual(expected!.weights);
    expect(sample.stations.map((s) => model.stations.indexOf(s))).toEqual(
      expected!.vertices,
    );
  });
});

describe("sibsonTemperatureAt", () => {
  it("returns the station's own temperature exactly at its location", () => {
    const model = buildStationModel(octahedron);

    const sample = sibsonTemperatureAt(model, { lat: 0, lon: 0 }); // station A

    expect(sample.method).toBe("sibson");
    expect(Math.abs(sample.tempC - 10)).toBeLessThan(1e-9);
  });

  it("averages every antipodal symmetric pair to the same 15 at their shared symmetry point (pure symmetry, no magic constants)", () => {
    // Every antipodal pair (N,S), (A,B), (C,D) averages to 15, and (0, 45)
    // is equidistant from both stations of each pair by the octahedron's
    // own symmetry -- so the Sibson-interpolated value there must be 15
    // regardless of the details of how the weights are computed.
    const symmetricPairs = [
      station("N", 90, 0, 5),
      station("S", -90, 0, 25),
      station("A", 0, 0, 10),
      station("B", 0, 90, 20),
      station("C", 0, 180, 0),
      station("D", 0, -90, 30),
    ];
    const model = buildStationModel(symmetricPairs);

    const sample = sibsonTemperatureAt(model, { lat: 0, lon: 45 });

    expect(sample.method).toBe("sibson");
    expect(Math.abs(sample.tempC - 15)).toBeLessThan(1e-9);
  });
});
