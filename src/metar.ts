import { gunzipSync } from "node:zlib";
import type { Station } from "./station";

export const METAR_CACHE_URL =
  "https://aviationweather.gov/data/cache/metars.cache.csv.gz";

interface ColumnIndices {
  station_id: number;
  observation_time: number;
  latitude: number;
  longitude: number;
  temp_c: number;
}

/**
 * Parses the METAR cache CSV format served at {@link METAR_CACHE_URL}.
 *
 * The file may carry preamble lines ("No errors", a result count, ...)
 * before the real header; everything up to the first line starting with
 * `raw_text,` is ignored. Columns are located by header name rather than
 * position, using each name's first occurrence — the header repeats some
 * names (e.g. `sky_cover`) for repeated cloud layers.
 */
export function parseMetarCsv(text: string): Station[] {
  const lines = text.split(/\r?\n/);

  const headerIndex = lines.findIndex((line) => line.startsWith("raw_text,"));
  if (headerIndex === -1) {
    throw new Error(
      'parseMetarCsv: no header line found (expected a line starting with "raw_text,")',
    );
  }
  const columns = locateColumns(splitCsvLine(lines[headerIndex]));

  const stations: Station[] = [];
  for (const line of lines.slice(headerIndex + 1)) {
    if (line.trim() === "") continue;
    const station = toStation(splitCsvLine(line), columns);
    if (station) {
      stations.push(station);
    }
  }
  return stations;
}

/**
 * Downloads the METAR cache file. The body is served gzip-compressed as
 * `application/octet-stream`; this decompresses it and returns the raw CSV
 * text. Callers own caching and storage — nothing is written to disk here.
 */
export async function fetchMetarCsv(
  url: string = METAR_CACHE_URL,
): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(
      `fetchMetarCsv: request to ${url} failed with status ${res.status}`,
    );
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  // Defensive: some proxies pre-decompress, so only gunzip if the gzip
  // magic bytes are actually present.
  const isGzip = buffer[0] === 0x1f && buffer[1] === 0x8b;
  return isGzip ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
}

function requireColumn(headerFields: string[], name: string): number {
  const index = headerFields.indexOf(name);
  if (index === -1) {
    throw new Error(`parseMetarCsv: missing required column "${name}"`);
  }
  return index;
}

// Columns are looked up by indexOf, which returns the first occurrence —
// required because the header repeats some names later in the row.
function locateColumns(headerFields: string[]): ColumnIndices {
  return {
    station_id: requireColumn(headerFields, "station_id"),
    observation_time: requireColumn(headerFields, "observation_time"),
    latitude: requireColumn(headerFields, "latitude"),
    longitude: requireColumn(headerFields, "longitude"),
    temp_c: requireColumn(headerFields, "temp_c"),
  };
}

function toStation(
  fields: string[],
  columns: ColumnIndices,
): Station | undefined {
  const id = fields[columns.station_id] ?? "";
  if (id === "") return undefined;

  const latText = fields[columns.latitude] ?? "";
  const lonText = fields[columns.longitude] ?? "";
  const tempText = fields[columns.temp_c] ?? "";
  if (latText === "" || lonText === "" || tempText === "") return undefined;

  const lat = Number(latText);
  const lon = Number(lonText);
  const tempC = Number(tempText);
  if (Number.isNaN(lat) || Number.isNaN(lon) || Number.isNaN(tempC)) {
    return undefined;
  }

  // The live feed marks stations with an unknown location using the
  // sentinel -99.99,-99.99; lat -99.99 falls outside [-90, 90], so the
  // range check below drops it along with any other out-of-range coordinate.
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return undefined;

  return {
    id,
    lat,
    lon,
    tempC,
    obsTime: fields[columns.observation_time] ?? "",
  };
}

/**
 * Splits a single CSV record on commas that fall outside double quotes.
 * `""` inside a quoted field is an escaped literal quote. Records in this
 * format never span multiple lines, so a single-line splitter is enough —
 * no need to track quote state across lines.
 */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++; // consume the second character of the escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}
