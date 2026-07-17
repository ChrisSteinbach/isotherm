import { locateTriangle, toCartesian, type LatLon } from "spherical-delaunay";
import type { StationModel } from "./model";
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
