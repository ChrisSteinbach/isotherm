import { vertexLatLon } from "spherical-delaunay";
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

describe("buildStationModel", () => {
  it("triangulates a global station set", () => {
    const model = buildStationModel(octahedron);

    expect(model.stations).toHaveLength(6);
    expect(model.fd.triangleVertices.length / 3).toBe(8);
  });

  it("keeps station metadata attached to the right vertex", () => {
    const model = buildStationModel(octahedron);

    for (let v = 0; v < model.stations.length; v++) {
      const s = model.stations[v];
      const { lat, lon } = vertexLatLon(model.fd, v);
      expect(lat).toBeCloseTo(s.lat, 6);
      if (Math.abs(s.lat) < 90) {
        // Longitude is degenerate at the poles.
        expect(lon).toBeCloseTo(s.lon, 6);
      }
    }
  });
});
