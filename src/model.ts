import {
  buildTriangulation,
  convexHull,
  createQueryContext,
  flattenTriangulation,
  toCartesian,
  type FlatDelaunay,
  type QueryContext,
} from "spherical-delaunay";
import type { Station } from "./station";

/** Triangulated station network, ready for spatial queries. */
export interface StationModel {
  /**
   * Stations that survived as triangulation vertices, indexed by vertex
   * index. Input stations dropped by the hull (interior/duplicate points)
   * are absent — always look stations up through this array, never through
   * the input list.
   */
  stations: Station[];
  fd: FlatDelaunay;
  ctx: QueryContext;
}

export function buildStationModel(stations: Station[]): StationModel {
  const points = stations.map((s) => toCartesian(s));
  const tri = buildTriangulation(convexHull(points));
  const fd = flattenTriangulation(tri);
  return {
    stations: tri.originalIndices.map((i) => stations[i]),
    fd,
    ctx: createQueryContext(fd),
  };
}
