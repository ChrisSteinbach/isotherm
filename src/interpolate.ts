import { locateTriangle, toCartesian, type LatLon } from "spherical-delaunay";
import type { StationModel } from "./model";
import { sibsonWeights } from "./sibson";
import type { Station } from "./station";

/** A temperature estimate at a queried location, interpolated from the
 * three stations of the containing triangle. */
export interface TemperatureSample {
  tempC: number;
  /** The three stations of the containing triangle, aligned with `weights`. */
  stations: [Station, Station, Station];
  weights: [number, number, number];
  /** Containing triangle — pass back as startTriangle for coherent queries (e.g. scanline rendering). */
  triangle: number;
}

/** Interpolate temperature at `loc` from the triangle of stations containing it. */
export function temperatureAt(
  model: StationModel,
  loc: LatLon,
  startTriangle?: number,
): TemperatureSample {
  const p = toCartesian(loc);
  const location = locateTriangle(model.ctx, p, startTriangle);
  if (location === null) {
    throw new Error(
      "locateTriangle returned null — full-sphere triangulation should contain every query point",
    );
  }
  const { triangle, vertices, weights } = location;

  const stations: [Station, Station, Station] = [
    model.stations[vertices[0]],
    model.stations[vertices[1]],
    model.stations[vertices[2]],
  ];
  const tempC =
    weights[0] * stations[0].tempC +
    weights[1] * stations[1].tempC +
    weights[2] * stations[2].tempC;

  return { tempC, stations, weights, triangle };
}

/** A temperature estimate at a queried location, interpolated from all of
 * its natural neighbors via Sibson weights. */
export interface SibsonTemperatureSample {
  tempC: number;
  /** Natural-neighbor stations, aligned with `weights`. */
  stations: Station[];
  weights: number[];
  /** Containing triangle — pass back as startTriangle for coherent queries (e.g. scanline rendering). */
  triangle: number;
  /** "sibson" normally; "fallback" = degraded to the containing triangle's barycentric weights. */
  method: "sibson" | "fallback";
}

/** Interpolate temperature at `loc` from all of its natural neighbors
 * (Sibson/natural-neighbor interpolation) — smoother than {@link temperatureAt}
 * across triangle boundaries, at the cost of more work per query. */
export function sibsonTemperatureAt(
  model: StationModel,
  loc: LatLon,
  startTriangle?: number,
): SibsonTemperatureSample {
  const p = toCartesian(loc);
  const result = sibsonWeights(model.ctx, model.cd, p, startTriangle);
  if (result === null) {
    throw new Error(
      "sibsonWeights returned null — full-sphere triangulation should contain every query point",
    );
  }
  const { stations: vertices, weights, triangle, method } = result;

  const stations = vertices.map((v) => model.stations[v]);
  let tempC = 0;
  for (let i = 0; i < stations.length; i++) {
    tempC += weights[i] * stations[i].tempC;
  }

  return { tempC, stations, weights, triangle, method };
}
