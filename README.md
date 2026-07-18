# isotherm

A global temperature map interpolated from raw weather-station observations.

Second consumer of the [`spherical-delaunay`](https://github.com/ChrisSteinbach/spherical-delaunay)
package (the first is [WikiRadar](https://github.com/ChrisSteinbach/tour-guide)). This project exists to put real
design pressure on the library API from a direction WikiRadar never pulls:
point location, interpolation weights, and eventually the Voronoi dual — not
just nearest-vertex queries.

## How it works

METAR surface observations (airport weather stations, a few thousand worldwide)
are triangulated on the unit sphere (spherical Delaunay via 3D convex hull).
Temperature at an arbitrary point is interpolated from the containing
triangle's stations using spherical barycentric weights.

Station density is realistically pathological: dense over continents, near-empty
over oceans — giant skinny ocean triangles are part of the point.

## Usage

```bash
npm install
npm run cli -- fetch                 # download current METAR observations → data/
npm run cli -- nearest 59.33 18.07   # nearest station(s) to a lat/lon
npm run cli -- temp 59.33 18.07      # interpolated temperature at a lat/lon
npm run cli -- temp 59.33 18.07 --sibson  # ...via natural-neighbor interpolation instead
npm run cli -- render                # world temperature map → out/world.png
npm run cli -- render --sibson       # ...via natural-neighbor interpolation → out/world-sibson.png
npm test                             # typecheck + unit tests
```

## Roadmap

- [x] M1: stations parsed + triangulated + nearest-station CLI
      (~5k stations → ~10k triangles in ~100 ms)
- [x] M2: barycentric interpolation at arbitrary lat/lon
- [x] M3: rendered world map (equirectangular heatmap + isotherm contours;
      1440×720 ≈ 1M interpolations in ~300 ms via containing-triangle hints)
- [x] M4: natural-neighbor (Sibson) interpolation via the Voronoi dual —
      smooths the visible flat-shading of giant ocean triangles and finally
      exercises `sphericalCircumcenter`
- [ ] Data source 2: NOAA GHCN daily/monthly (historical/climate views)

### M4: natural-neighbor interpolation

Plain barycentric interpolation (M2/M3) is linear within a triangle but has
a slope discontinuity — a visible kink in the rendered field — at every
triangle edge. Over dense continental station networks that's invisible;
over the giant, skinny triangles that show up wherever the METAR network is
sparse (mid-ocean), it reads as flat-shaded facets. Sibson interpolation
(`sibsonTemperatureAt`, `docs/sibson.md`) fixes that by blending over _all_
of a point's natural neighbors — not just the 3 corners of one triangle —
with weights that vary continuously in value and first derivative
everywhere except exactly at a station.

```bash
npm run cli -- render            # barycentric, out/world.png
npm run cli -- render --sibson   # natural-neighbor, out/world-sibson.png
```

On the current station set (4949 stations, 9894 triangles), a 1440×720
render took 1.1 s barycentric vs. 4.5 s natural-neighbor (both well under
the width-1440 budget M3 set) — the extra cost is the per-pixel cavity walk
and area computation, done freshly at every pixel (no equivalent of the
triangle-walk warm start exists for the cavity itself, though the walk that
locates the _starting_ triangle still benefits from it). Across the full
render, 2 of 1,036,800 pixels degraded to the barycentric fallback — the
area-conservation guard is a real long-tail safety net, not a common case.

## API friction log

The point of this project: everything awkward about consuming
`spherical-delaunay` gets fed back as tour-guide beads before the library API
stabilizes.

- `tour-guide-rlfv` — point-location query (containing triangle + weights)
- `tour-guide-c0hv` — publishable packaging: resolved. The library is now
  published as [`spherical-delaunay@0.1.0`](https://www.npmjs.com/package/spherical-delaunay)
  and consumed from the npm registry (previously a `file:` dependency on the
  in-monorepo source).
- `tour-guide-19xc` — circumcenters are dropped by serialization/flattening, so
  every consumer that needs them (Sibson does, once per triangle) has to
  recompute from scratch; `circumdata.ts` is the prototype for a
  library-side accessor.
- `tour-guide-ewgu` — `sphericalCircumcenter`'s centroid-side sign convention
  turns out to be exactly the outward/empty-circumcap (Voronoi) side for
  faces of an origin-containing hull, which Sibson relies on for both hull
  triangles and the newly-inserted ones — but that guarantee isn't
  documented on the function itself.
- `tour-guide-hyu6` — spherical polygon area (Van Oosterom–Strackee signed
  excess, fanned from a vertex) had to be built consumer-side
  (`spherical-area.ts`); a reasonable candidate for a library primitive.
- `tour-guide-9szd` — `vertexNeighbors`' iteration order/winding is
  undocumented. Sibson sidesteps it entirely by pivoting around vertices
  with `triangleNeighbors` directly (see `docs/sibson.md`), which turned out
  to be the primitive that actually matters for this kind of walk.
