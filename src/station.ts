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
