import { gzipSync } from "node:zlib";
import { METAR_CACHE_URL, fetchMetarCsv, parseMetarCsv } from "./metar";

describe("parseMetarCsv", () => {
  it("parses a well-formed row, including a quoted raw_text field containing commas", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"METAR KDAG 171550Z, AUTO 03004KT 10SM CLR 32/12 A2993",KDAG,2026-07-17T15:50:00.000Z,34.8537,-116.7870,32.2\n';

    const stations = parseMetarCsv(csv);

    expect(stations).toEqual([
      {
        id: "KDAG",
        lat: 34.8537,
        lon: -116.787,
        tempC: 32.2,
        obsTime: "2026-07-17T15:50:00.000Z",
      },
    ]);
  });

  it("skips preamble lines before the raw_text header", () => {
    const csv =
      "No errors\n" +
      "No warnings\n" +
      "1 results\n" +
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",ABC,2026-07-17T12:00:00.000Z,10,20,15\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.id)).toEqual(["ABC"]);
  });

  it("parses correctly when the header is already the first line", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",XYZ,2026-07-17T12:00:00.000Z,1,2,3\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.id)).toEqual(["XYZ"]);
  });

  it("uses the first occurrence of a header column name that repeats", () => {
    // The real feed repeats sky_cover 4 times; simulate the same shape with
    // a required column (latitude) to prove the *first* one wins.
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c,latitude\n" +
      '"raw",ABC,2026-07-17T12:00:00.000Z,10.5,20.5,15,99.9\n';

    const stations = parseMetarCsv(csv);

    expect(stations[0].lat).toBe(10.5);
  });

  it("drops a row with a blank temp_c", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",NOTEMP,2026-07-17T12:00:00.000Z,40,-70,\n' +
      '"raw",OK,2026-07-17T12:00:00.000Z,41,-71,10\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.id)).toEqual(["OK"]);
  });

  it("drops a row with blank latitude/longitude", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",NOPOS,2026-07-17T12:00:00.000Z,,,10\n' +
      '"raw",OK,2026-07-17T12:00:00.000Z,41,-71,10\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.id)).toEqual(["OK"]);
  });

  it("drops rows with the -99.99,-99.99 sentinel used for unknown station locations", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",UNKNOWN,2026-07-17T12:00:00.000Z,-99.99,-99.99,10\n' +
      '"raw",OK,2026-07-17T12:00:00.000Z,41,-71,10\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.id)).toEqual(["OK"]);
  });

  it("parses decimal and negative temperatures", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",POS,2026-07-17T12:00:00.000Z,10,20,26.1\n' +
      '"raw",NEG,2026-07-17T12:00:00.000Z,10,20,-28.6\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.tempC)).toEqual([26.1, -28.6]);
  });

  it("skips blank and whitespace-only lines between data rows", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,longitude,temp_c\n" +
      '"raw",A,2026-07-17T12:00:00.000Z,40,-70,10\n' +
      "\n" +
      "   \n" +
      '"raw",B,2026-07-17T12:00:00.000Z,41,-71,11\n';

    const stations = parseMetarCsv(csv);

    expect(stations.map((s) => s.id)).toEqual(["A", "B"]);
  });

  it("throws when there is no raw_text header line anywhere in the input", () => {
    const csv = "just some text\nwith no header at all\n";

    expect(() => parseMetarCsv(csv)).toThrow(/header/i);
  });

  it("throws naming the missing column when a required column is absent", () => {
    const csv =
      "raw_text,station_id,observation_time,latitude,temp_c\n" +
      '"raw",ABC,2026-07-17T12:00:00.000Z,10,15\n';

    expect(() => parseMetarCsv(csv)).toThrow(/longitude/);
  });
});

describe("fetchMetarCsv", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gunzips a gzip-compressed response body", async () => {
    const csv = 'raw_text,station_id\n"raw",ABC\n';
    const compressed = gzipSync(csv);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(compressed, { status: 200 })),
    );

    const text = await fetchMetarCsv(
      "https://example.test/metars.cache.csv.gz",
    );

    expect(text).toBe(csv);
  });

  it("returns the body as-is when it is not gzip-compressed", async () => {
    const csv = 'raw_text,station_id\n"raw",ABC\n';
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(csv, { status: 200 })),
    );

    const text = await fetchMetarCsv("https://example.test/metars.csv");

    expect(text).toBe(csv);
  });

  it("defaults to METAR_CACHE_URL when no url is given", async () => {
    const fetchSpy = vi.fn(
      async () => new Response("raw_text,station_id\n", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    await fetchMetarCsv();

    expect(fetchSpy).toHaveBeenCalledWith(METAR_CACHE_URL);
  });

  it("throws an error including the status code when the response is not ok", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 503 })),
    );

    await expect(
      fetchMetarCsv("https://example.test/metars.csv"),
    ).rejects.toThrow("503");
  });
});
