# isotherm

A global temperature map interpolated from raw weather-station observations.

Second consumer of the [`spherical-delaunay`](../tour-guide/lib/spherical-delaunay)
package (the first is [WikiRadar](../tour-guide)). This project exists to put real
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
npm run cli -- render                # world temperature map → out/world.png
npm test                             # typecheck + unit tests
```

## Roadmap

- [x] M1: stations parsed + triangulated + nearest-station CLI
      (~5k stations → ~10k triangles in ~100 ms)
- [x] M2: barycentric interpolation at arbitrary lat/lon
- [x] M3: rendered world map (equirectangular heatmap + isotherm contours;
      1440×720 ≈ 1M interpolations in ~300 ms via containing-triangle hints)
- [ ] M4: natural-neighbor (Sibson) interpolation via the Voronoi dual —
      smooths the visible flat-shading of giant ocean triangles and finally
      exercises `sphericalCircumcenter`
- [ ] Data source 2: NOAA GHCN daily/monthly (historical/climate views)

## API friction log

The point of this project: everything awkward about consuming
`spherical-delaunay` gets fed back as tour-guide beads before the library API
stabilizes.

- `tour-guide-rlfv` — point-location query (containing triangle + weights)
- `tour-guide-c0hv` — publishable packaging (currently consumed as TS source
  via a `file:` dependency; requires a TS-aware toolchain)
