/** A surface observation from any source (METAR now, GHCN later). */
export interface Station {
  id: string;
  /** Degrees, positive north. */
  lat: number;
  /** Degrees, positive east. */
  lon: number;
  tempC: number;
  /** ISO 8601 observation timestamp. */
  obsTime: string;
}

/**
 * Drops stations whose (lat, lon) exactly coincide with an earlier-kept
 * station's, keeping whichever has the more recent `obsTime` (compared via
 * `Date.parse`). Ties, and pairs where either `obsTime` fails to parse,
 * keep the station that appears earlier in `stations`.
 *
 * Near-duplicate coordinates (stations a few meters apart) are left alone —
 * only exact `===` matches are collapsed. Exact coincidence has to go
 * because the downstream spherical triangulation produces degenerate NaN
 * triangles for coincident points.
 *
 * The result keeps the surviving stations in their original relative order.
 */
export function dedupeStations(stations: Station[]): Station[] {
  const winnerIndexByCoord = new Map<string, number>();

  stations.forEach((station, index) => {
    const key = `${station.lat},${station.lon}`;
    const currentWinner = winnerIndexByCoord.get(key);
    const isNewWinner =
      currentWinner === undefined ||
      Date.parse(station.obsTime) > Date.parse(stations[currentWinner].obsTime);
    if (isNewWinner) {
      winnerIndexByCoord.set(key, index);
    }
  });

  const winnerIndices = new Set(winnerIndexByCoord.values());
  return stations.filter((_, index) => winnerIndices.has(index));
}
