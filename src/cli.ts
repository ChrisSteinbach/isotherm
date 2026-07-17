import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { findNearestVertices, toCartesian } from "spherical-delaunay";
import { temperatureAt } from "./interpolate";
import { fetchMetarCsv, parseMetarCsv } from "./metar";
import { buildStationModel, type StationModel } from "./model";
import { renderTemperatureMap } from "./render";
import { dedupeStations, type Station } from "./station";

const DATA_FILE = "data/metars.csv";
const EARTH_RADIUS_KM = 6371;

const USAGE = `usage:
  isotherm fetch                  download current METAR observations → ${DATA_FILE}
  isotherm nearest <lat> <lon> [k]  k nearest stations (default 3)
  isotherm temp <lat> <lon>       interpolated temperature at a point
  isotherm render [width]         world temperature map → out/world.png (default width 1440)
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
  const [command, ...args] = process.argv.slice(2);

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
      const sample = temperatureAt(model, loc);
      console.log(`${sample.tempC.toFixed(1)} °C at ${loc.lat},${loc.lon}`);
      for (let i = 0; i < 3; i++) {
        const weight = (sample.weights[i] * 100).toFixed(1).padStart(5);
        console.log(`  ${weight}%  ${describe(sample.stations[i])}`);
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
      const png = renderTemperatureMap(model, { width });
      const elapsed = Math.round(performance.now() - started);
      mkdirSync("out", { recursive: true });
      writeFileSync("out/world.png", png);
      console.log(`wrote out/world.png (${width}px wide) in ${elapsed} ms`);
      break;
    }

    default:
      fail(USAGE);
  }
}

await main();
