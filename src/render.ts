import { PNG } from "pngjs";
import type { LatLon } from "spherical-delaunay";
import { sibsonTemperatureAt, temperatureAt } from "./interpolate";
import type { StationModel } from "./model";

export interface RenderOptions {
  /** Pixel width; height is always width/2 (equirectangular). Default 1440. */
  width?: number;
  /** °C between isotherm contour lines. Default 5. */
  isothermStepC?: number;
  /** Use Sibson (natural-neighbor) interpolation instead of plain
   *  barycentric — smoother across triangle edges, at more work per pixel.
   *  Default false. */
  sibson?: boolean;
}

const DEFAULT_WIDTH = 1440;
const DEFAULT_ISOTHERM_STEP_C = 5;

// Fraction darkened toward black on a contour pixel, so lines read on both
// warm and cold fills.
const CONTOUR_DARKEN = 0.35;

/**
 * Diverging temperature colormap (dataviz rules: exactly two hues plus a
 * NEUTRAL midpoint — never a hue at the midpoint, never a rainbow). Cold arm
 * is the validated blue ramp (steps 700→100), the 0°C midpoint is the
 * neutral gray #f0efec, and the warm arm mirrors the blue arm's lightness
 * profile in red around the categorical red anchor #e34948. Equal stop count
 * per arm. The mapping is absolute (°C -> color), not normalized per-render,
 * so two renders taken on different days stay visually comparable.
 */
const PALETTE_STOPS: ReadonlyArray<{
  tempC: number;
  rgb: [number, number, number];
}> = [
  { tempC: -40, rgb: [0x0d, 0x36, 0x6b] },
  { tempC: -28, rgb: [0x1c, 0x5c, 0xab] },
  { tempC: -16, rgb: [0x39, 0x87, 0xe5] },
  { tempC: -8, rgb: [0x86, 0xb6, 0xef] },
  { tempC: -3, rgb: [0xcd, 0xe2, 0xfb] },
  { tempC: 0, rgb: [0xf0, 0xef, 0xec] },
  { tempC: 3, rgb: [0xf8, 0xd3, 0xc8] },
  { tempC: 8, rgb: [0xf0, 0xa1, 0x8e] },
  { tempC: 16, rgb: [0xe3, 0x49, 0x48] },
  { tempC: 28, rgb: [0xad, 0x27, 0x26] },
  { tempC: 40, rgb: [0x6f, 0x15, 0x13] },
];

/** Maps a temperature to an RGB color via the fixed diverging palette above,
 * clamping outside [-40, 40] and interpolating linearly between stops. */
export function colorForTemp(tempC: number): [number, number, number] {
  const first = PALETTE_STOPS[0];
  const last = PALETTE_STOPS[PALETTE_STOPS.length - 1];
  if (tempC <= first.tempC) return first.rgb;
  if (tempC >= last.tempC) return last.rgb;

  for (let i = 0; i < PALETTE_STOPS.length - 1; i++) {
    const a = PALETTE_STOPS[i];
    const b = PALETTE_STOPS[i + 1];
    if (tempC >= a.tempC && tempC <= b.tempC) {
      const t = (tempC - a.tempC) / (b.tempC - a.tempC);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t),
      ];
    }
  }
  /* istanbul ignore next -- unreachable: the clamps above cover the rest of the domain */
  return last.rgb;
}

/**
 * Pure sampling pass: row-major width×height grid of interpolated °C, one
 * value per equirectangular pixel center. Pixel (x, y) samples
 * lon = -180 + (x+0.5)/width * 360, lat = 90 - (y+0.5)/height * 180.
 *
 * Consecutive pixels within a row are queried with the previous pixel's
 * containing triangle as a start hint (`temperatureAt`'s `startTriangle`),
 * which turns each lookup after the first-in-row into an O(1) walk instead
 * of a fresh nearest-vertex search — essential at ~1M pixels for a full
 * render. The hint resets at the start of every row.
 *
 * `sibson` swaps the sampler to {@link sibsonTemperatureAt} — both
 * samplers return a `{tempC, triangle}`-shaped result, so the warm-start
 * chaining above works identically either way. Sibson samples that degrade
 * to the barycentric fallback are counted and, if any occurred, reported in
 * a single summary line once the grid finishes (not per-pixel — this runs
 * at up to ~1M samples).
 */
export function temperatureGrid(
  model: StationModel,
  width: number,
  height: number,
  sibson = false,
): Float32Array {
  const grid = new Float32Array(width * height);
  let fallbackCount = 0;

  for (let y = 0; y < height; y++) {
    const lat = 90 - ((y + 0.5) / height) * 180;
    let startTriangle: number | undefined;

    for (let x = 0; x < width; x++) {
      const lon = -180 + ((x + 0.5) / width) * 360;
      const loc: LatLon = { lat, lon };

      if (sibson) {
        const sample = sibsonTemperatureAt(model, loc, startTriangle);
        grid[y * width + x] = sample.tempC;
        startTriangle = sample.triangle;
        if (sample.method === "fallback") fallbackCount++;
      } else {
        const sample = temperatureAt(model, loc, startTriangle);
        grid[y * width + x] = sample.tempC;
        startTriangle = sample.triangle;
      }
    }
  }

  if (fallbackCount > 0) {
    console.error(
      `sibson fallback on ${fallbackCount} of ${width * height} pixels`,
    );
  }

  return grid;
}

/** Height of the legend strip appended below a map of the given width. */
export function legendHeight(width: number): number {
  return Math.max(20, Math.round(width * 0.03));
}

/**
 * Full equirectangular world map: the temperature field colored by
 * {@link colorForTemp}, with isotherm contour lines overlaid and a labeled
 * color-scale legend strip appended below, encoded as a PNG buffer. No
 * coastlines or station markers in this version.
 */
export function renderTemperatureMap(
  model: StationModel,
  opts: RenderOptions = {},
): Buffer {
  const width = opts.width ?? DEFAULT_WIDTH;
  const height = Math.round(width / 2);
  const step = opts.isothermStepC ?? DEFAULT_ISOTHERM_STEP_C;
  const legend = legendHeight(width);

  const grid = temperatureGrid(model, width, height, opts.sibson ?? false);
  const band = (index: number): number => Math.floor(grid[index] / step);

  const png = new PNG({ width, height: height + legend });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const isContour =
        (x > 0 && band(index) !== band(index - 1)) ||
        (y > 0 && band(index) !== band(index - width));

      const [r, g, b] = colorForTemp(grid[index]);
      const shade = isContour ? 1 - CONTOUR_DARKEN : 1;

      const pixel = index * 4;
      png.data[pixel] = Math.round(r * shade);
      png.data[pixel + 1] = Math.round(g * shade);
      png.data[pixel + 2] = Math.round(b * shade);
      png.data[pixel + 3] = 255;
    }
  }

  drawLegend(png, width, height, legend);
  return PNG.sync.write(png);
}

const SURFACE: [number, number, number] = [252, 252, 251]; // light chart surface
const INK: [number, number, number] = [11, 11, 11]; // primary text ink

function setPixel(
  png: PNG,
  x: number,
  y: number,
  [r, g, b]: [number, number, number],
): void {
  const idx = (y * png.width + x) * 4;
  png.data[idx] = r;
  png.data[idx + 1] = g;
  png.data[idx + 2] = b;
  png.data[idx + 3] = 255;
}

/** Horizontal −40…+40 °C gradient bar with tick labels, on a light strip. */
function drawLegend(
  png: PNG,
  width: number,
  top: number,
  height: number,
): void {
  for (let y = top; y < top + height; y++) {
    for (let x = 0; x < width; x++) {
      setPixel(png, x, y, SURFACE);
    }
  }

  const barLeft = Math.round(width * 0.15);
  const barRight = Math.round(width * 0.85);
  const barTop = top + Math.max(2, Math.round(height * 0.15));
  const barBottom = top + Math.round(height * 0.5);
  const tMin = PALETTE_STOPS[0].tempC;
  const tMax = PALETTE_STOPS[PALETTE_STOPS.length - 1].tempC;

  for (let x = barLeft; x < barRight; x++) {
    const t = tMin + ((x - barLeft) / (barRight - barLeft)) * (tMax - tMin);
    const color = colorForTemp(t);
    for (let y = barTop; y < barBottom; y++) {
      setPixel(png, x, y, color);
    }
  }

  const scale = Math.max(1, Math.floor(width / 640));
  const labelTop = barBottom + 2 * scale;
  for (const tick of [-40, -20, 0, 20, 40]) {
    const x = Math.round(
      barLeft + ((tick - tMin) / (tMax - tMin)) * (barRight - barLeft),
    );
    const text = String(tick);
    const textWidth = text.length * 4 * scale - scale;
    drawText(
      png,
      text,
      Math.min(Math.max(0, x - Math.floor(textWidth / 2)), width - textWidth),
      labelTop,
      scale,
    );
  }
}

/** 3×5 bitmap glyphs — just enough for signed integer tick labels. */
const GLYPHS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "-": ["000", "000", "111", "000", "000"],
};

function drawText(
  png: PNG,
  text: string,
  x: number,
  y: number,
  scale: number,
): void {
  let cursor = x;
  for (const ch of text) {
    const glyph = GLYPHS[ch];
    if (!glyph) {
      cursor += 4 * scale;
      continue;
    }
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col < 3; col++) {
        if (glyph[row][col] !== "1") continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            setPixel(png, cursor + col * scale + dx, y + row * scale + dy, INK);
          }
        }
      }
    }
    cursor += 4 * scale;
  }
}
