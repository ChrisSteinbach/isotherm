import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { findNearestVertices, toCartesian } from "spherical-delaunay";
import { sibsonTemperatureAt, temperatureAt } from "./interpolate";
import { fetchMetarCsv, parseMetarCsv } from "./metar";
import { buildStationModel, type StationModel } from "./model";
import { renderTemperatureMap } from "./render";
import { dedupeStations, type Station } from "./station";

const DATA_FILE = "data/metars.csv";
const EARTH_RADIUS_KM = 6371;

const USAGE = `usage:
  isotherm fetch                  download current METAR observations → ${DATA_FILE}
  isotherm nearest <lat> <lon> [k]  k nearest stations (default 3)
  isotherm temp <lat> <lon> [--sibson]  interpolated temperature at a point
                                   (--sibson: natural-neighbor instead of barycentric)
  isotherm render [width] [--sibson]  world temperature map → out/world.png
                                   (--sibson: → out/world-sibson.png, natural-neighbor) (default width 1440)
`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function parseLatLon(
  latText: string,
  lonText: string,
): { lat: number; lon: number } {
  const lat = Number(latText);
  const lon = Number(lonText);
  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    fail(`not a lat/lon pair: ${latText} ${lonText}\n${USAGE}`);
  }
  if (lat < -90 || lat > 90) fail(`latitude out of range [-90, 90]: ${lat}`);
  if (lon < -180 || lon > 180)
    fail(`longitude out of range [-180, 180]: ${lon}`);
  return { lat, lon };
}

function loadModel(): StationModel {
  let text: string;
  try {
    text = readFileSync(DATA_FILE, "utf8");
  } catch {
    fail(`no station data at ${DATA_FILE} — run "isotherm fetch" first`);
  }
  const parsed = parseMetarCsv(text);
  const stations = dedupeStations(parsed);
  const model = buildStationModel(stations);
  console.error(
    `${parsed.length} observations → ${model.stations.length} stations, ` +
      `${model.fd.triangleVertices.length / 3} triangles`,
  );
  return model;
}

function describe(station: Station): string {
  const coords = `${station.lat.toFixed(3)},${station.lon.toFixed(3)}`;
  return `${station.id.padEnd(8)} ${coords.padStart(18)}  ${station.tempC.toFixed(1).padStart(6)} °C  (${station.obsTime})`;
}

async function main(): Promise<void> {
  const [command, ...rawArgs] = process.argv.slice(2);
  const sibson = rawArgs.includes("--sibson");
  const args = rawArgs.filter((a) => !a.startsWith("--"));

  switch (command) {
    case "fetch": {
      const text = await fetchMetarCsv();
      mkdirSync("data", { recursive: true });
      writeFileSync(DATA_FILE, text);
      const rows = text.split("\n").length;
      console.log(`wrote ${DATA_FILE} (${rows} lines)`);
      break;
    }

    case "nearest": {
      if (args.length < 2) fail(USAGE);
      const loc = parseLatLon(args[0], args[1]);
      const k = args[2] ? Number(args[2]) : 3;
      if (!Number.isInteger(k) || k < 1)
        fail(`k must be a positive integer: ${args[2]}`);

      const model = loadModel();
      const { hits } = findNearestVertices(model.ctx, toCartesian(loc), k);
      for (const hit of hits) {
        const km = hit.distance * EARTH_RADIUS_KM;
        console.log(
          `${km.toFixed(1).padStart(8)} km  ${describe(model.stations[hit.vertex])}`,
        );
      }
      break;
    }

    case "temp": {
      if (args.length < 2) fail(USAGE);
      const loc = parseLatLon(args[0], args[1]);

      const model = loadModel();
      if (sibson) {
        const sample = sibsonTemperatureAt(model, loc);
        console.log(
          `${sample.tempC.toFixed(1)} °C at ${loc.lat},${loc.lon} [method: ${sample.method}]`,
        );
        const byWeightDesc = sample.stations
          .map((station, i) => ({ station, weight: sample.weights[i] }))
          .sort((a, b) => b.weight - a.weight);
        for (const { station, weight } of byWeightDesc) {
          console.log(
            `  ${(weight * 100).toFixed(1).padStart(5)}%  ${describe(station)}`,
          );
        }
      } else {
        const sample = temperatureAt(model, loc);
        console.log(`${sample.tempC.toFixed(1)} °C at ${loc.lat},${loc.lon}`);
        for (let i = 0; i < 3; i++) {
          const weight = (sample.weights[i] * 100).toFixed(1).padStart(5);
          console.log(`  ${weight}%  ${describe(sample.stations[i])}`);
        }
      }
      break;
    }

    case "render": {
      const width = args[0] ? Number(args[0]) : 1440;
      if (!Number.isInteger(width) || width < 64) {
        fail(`width must be an integer >= 64: ${args[0]}`);
      }

      const model = loadModel();
      const started = performance.now();
      const png = renderTemperatureMap(model, { width, sibson });
      const elapsed = Math.round(performance.now() - started);
      mkdirSync("out", { recursive: true });
      const outFile = sibson ? "out/world-sibson.png" : "out/world.png";
      writeFileSync(outFile, png);
      console.log(`wrote ${outFile} (${width}px wide) in ${elapsed} ms`);
      break;
    }

    default:
      fail(USAGE);
  }
}

await main();
