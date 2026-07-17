import { PNG } from "pngjs";
import { buildStationModel } from "./model";
import {
  colorForTemp,
  legendHeight,
  renderTemperatureMap,
  temperatureGrid,
} from "./render";
import type { Station } from "./station";

function station(id: string, lat: number, lon: number, tempC: number): Station {
  return { id, lat, lon, tempC, obsTime: "2026-07-17T12:00:00Z" };
}

// Octahedral station layout: 6 vertices, 8 triangles, covers the sphere.
// Distinct temps per vertex so interpolation across triangles is meaningful.
const octahedron = [
  station("N", 90, 0, 0),
  station("S", -90, 0, 40),
  station("A", 0, 0, 10),
  station("B", 0, 90, 20),
  station("C", 0, 180, 30),
  station("D", 0, -90, 25),
];

describe("temperatureGrid", () => {
  it("produces only finite values within the range of the station temperatures", () => {
    const model = buildStationModel(octahedron);

    const grid = temperatureGrid(model, 64, 32);

    const temps = octahedron.map((s) => s.tempC);
    const min = Math.min(...temps);
    const max = Math.max(...temps);
    for (const t of grid) {
      expect(Number.isFinite(t)).toBe(true);
      expect(t).toBeGreaterThanOrEqual(min);
      expect(t).toBeLessThanOrEqual(max);
    }
  });

  it("estimates close to a station's own temperature at the grid cell nearest that station", () => {
    const model = buildStationModel(octahedron);
    const width = 64;
    const height = 32;

    const grid = temperatureGrid(model, width, height);

    // Station A sits at (lat 0, lon 0); invert the pixel-center mapping to
    // find the cell closest to it.
    const stationA = octahedron.find((s) => s.id === "A")!;
    const x = Math.floor(((stationA.lon + 180) / 360) * width);
    const y = Math.floor(((90 - stationA.lat) / 180) * height);

    const estimate = grid[y * width + x];
    expect(Math.abs(estimate - stationA.tempC)).toBeLessThanOrEqual(2);
  });
});

describe("colorForTemp", () => {
  it("returns the exact stop color at an anchor temperature", () => {
    expect(colorForTemp(0)).toEqual([0xf0, 0xef, 0xec]);
    expect(colorForTemp(40)).toEqual([0x6f, 0x15, 0x13]);
    expect(colorForTemp(-40)).toEqual([0x0d, 0x36, 0x6b]);
  });

  it("returns a channelwise value strictly between neighboring stops for an in-between temperature", () => {
    const below = colorForTemp(16);
    const above = colorForTemp(28);

    const between = colorForTemp(22);

    for (let channel = 0; channel < 3; channel++) {
      expect(between[channel]).toBeGreaterThan(
        Math.min(below[channel], above[channel]),
      );
      expect(between[channel]).toBeLessThan(
        Math.max(below[channel], above[channel]),
      );
    }
  });

  it("clamps to the end stop colors beyond the palette's range", () => {
    expect(colorForTemp(-100)).toEqual(colorForTemp(-40));
    expect(colorForTemp(1000)).toEqual(colorForTemp(40));
  });
});

describe("renderTemperatureMap", () => {
  it("returns a PNG buffer with the requested dimensions", () => {
    const model = buildStationModel(octahedron);

    const buffer = renderTemperatureMap(model, { width: 64 });

    const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    expect([...buffer.subarray(0, 8)]).toEqual(pngSignature);

    const decoded = PNG.sync.read(buffer);
    expect(decoded.width).toBe(64);
    expect(decoded.height).toBe(32 + legendHeight(64));
  });

  it("appends a light legend strip below the map", () => {
    const model = buildStationModel(octahedron);

    const decoded = PNG.sync.read(renderTemperatureMap(model, { width: 64 }));

    // Bottom-left corner sits in the legend strip, on its light surface.
    const corner = (decoded.height - 1) * decoded.width * 4;
    expect([...decoded.data.subarray(corner, corner + 4)]).toEqual([
      252, 252, 251, 255,
    ]);
  });

  it("draws isotherm contours: a fine step changes pixels that a step wider than the whole range does not", () => {
    const model = buildStationModel(octahedron);

    const fine = PNG.sync.read(
      renderTemperatureMap(model, { width: 64, isothermStepC: 5 }),
    );
    const coarse = PNG.sync.read(
      renderTemperatureMap(model, { width: 64, isothermStepC: 1000 }),
    );

    expect(fine.data.equals(coarse.data)).toBe(false);
  });
});
