import { dedupeStations, type Station } from "./station";

function station(
  id: string,
  lat: number,
  lon: number,
  obsTime: string,
): Station {
  return { id, lat, lon, tempC: 15, obsTime };
}

describe("dedupeStations", () => {
  it("keeps the more recent station when it is listed after its exact-coordinate duplicate", () => {
    const older = station("A", 10, 20, "2026-01-01T00:00:00Z");
    const newer = station("B", 10, 20, "2026-01-02T00:00:00Z");

    const result = dedupeStations([older, newer]);

    expect(result.map((s) => s.id)).toEqual(["B"]);
  });

  it("keeps the more recent station when it is listed before its exact-coordinate duplicate", () => {
    const newer = station("A", 10, 20, "2026-01-02T00:00:00Z");
    const older = station("B", 10, 20, "2026-01-01T00:00:00Z");

    const result = dedupeStations([newer, older]);

    expect(result.map((s) => s.id)).toEqual(["A"]);
  });

  it("keeps the earlier station on an exact obsTime tie", () => {
    const first = station("A", 10, 20, "2026-01-01T00:00:00Z");
    const second = station("B", 10, 20, "2026-01-01T00:00:00Z");

    const result = dedupeStations([first, second]);

    expect(result.map((s) => s.id)).toEqual(["A"]);
  });

  it("keeps the earlier station when both obsTime values are unparseable", () => {
    const first = station("A", 10, 20, "not-a-date");
    const second = station("B", 10, 20, "also-not-a-date");

    const result = dedupeStations([first, second]);

    expect(result.map((s) => s.id)).toEqual(["A"]);
  });

  it("does not merge stations differing only in the 5th decimal place", () => {
    const a = station("A", 59.32938, 18.06858, "2026-01-01T00:00:00Z");
    const b = station("B", 59.32939, 18.06858, "2026-01-01T00:00:00Z");

    const result = dedupeStations([a, b]);

    expect(result.map((s) => s.id)).toEqual(["A", "B"]);
  });

  it("preserves each winner's own position, including a winner that was not first in its coordinate group", () => {
    const older = station("A", 10, 20, "2026-01-01T00:00:00Z");
    const distinct = station("B", 30, 40, "2026-01-01T00:00:00Z");
    const newer = station("C", 10, 20, "2026-01-03T00:00:00Z");

    const result = dedupeStations([older, distinct, newer]);

    expect(result.map((s) => s.id)).toEqual(["B", "C"]);
  });
});
