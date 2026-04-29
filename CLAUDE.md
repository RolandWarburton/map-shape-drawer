# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

**Full stack dev** (Traefik + frontend dev server + PocketBase via Docker):
```sh
./dev.sh
```

**Frontend only** (no PocketBase, no Traefik):
```sh
GOOGLE_API_KEY=your_key deno task dev   # serves at http://localhost:5173
```

**Production build** (outputs minified bundle to `dist/`):
```sh
deno task build
```

There are no tests.

## Environment

The frontend fetches Google Maps API credentials at runtime via the `/api/maps-session` endpoint. When running via Docker Compose, set the `API_KEY` in `.env` — PocketBase serves this endpoint, validating the auth token and returning a session ID and API key to the client.

## Architecture

The app is a satellite map with persistent, drawable shapes.

**Toolchain**: Deno + esbuild (via `scripts/dev.ts` / `scripts/build.ts`). No npm/node_modules — all dependencies resolved from `deno.json` imports (npm: specifiers).

**Deployment topology**: Traefik reverse-proxies both the frontend and PocketBase under the same origin. This is why `pocketbase.ts` connects to `window.location.origin` — no hardcoded backend URL. The `docker-compose.override.yml` swaps in the dev Traefik config (which proxies the live esbuild dev server instead of nginx).

**Map tiles**: Google Maps satellite tiles via `tile.googleapis.com`. A service worker (`sw.js`) intercepts these requests and caches them (50-day TTL, 100MB LRU cap).

**Authentication**: The app authenticates exclusively against the PocketBase `_superusers` collection — there are no regular `users` accounts. `login()` in `pocketbase.ts` calls `pb.collection("_superusers").authWithPassword()` directly.

**Shape persistence**: Shapes are stored in a PocketBase `shapes` collection as GeoJSON geometry. Each Leaflet layer gets a `_pbId` property linking it to its PocketBase record. The `GeomanControls` component owns all CRUD: `pm:create` → `saveShape`, `pm:edit` → `updateShape`, `pm:remove` → `deleteShape`. The `shapes` collection only has `id` and `geometry` fields — no `created`/`updated` timestamps — so `getShapes()` sorts by `-id` (ULIDs are time-ordered). The PocketBase JS SDK version must stay in sync with the server; server is currently v0.36.8, SDK is `npm:pocketbase@^0.26.8`.

**Custom drag interaction**: Geoman's draw toolbar is used for creating shapes only. All shape manipulation is via custom mouse events — Geoman's built-in drag mode is not used (it has a bug where dragging a rectangle fires `pm:create` with a new layer rather than moving the original).

- **Move** (`dblclick` on shape): records start layer-point and original latlngs; `mousemove` translates all vertices by the pixel delta via `latLngToLayerPoint`/`layerPointToLatLng`.
- **Edit mode** (`e` key toggle): shows orange corner handles and blue edge-midpoint handles. Dragging a corner rotates all vertices around the centroid in pixel space. Dragging an edge midpoint pushes that side perpendicular to itself — the drag is projected onto the edge's unit normal vector in pixel space, so it works correctly for both axis-aligned and rotated shapes. Edge handles appear for any 4-vertex polygon.
- All interactions fire `map.fire("pm:edit", { layer })` on `mouseup`, which triggers both the DB save (`onEdit` → `updateShape`) and the label update (`DimensionLabels.onEdit` → `setLabels`).
- `mousemove` and `mouseup` are registered on `document` (not on the map). Corner/edge handles use `bubblingMouseEvents: false`, which causes Leaflet to call `stopPropagation` on `mouseup` — if registered on the map, releasing the mouse over a handle would swallow the event and the save would never fire.

**Shape load deduplication**: `getShapes()` is called inside a `useEffect`. React StrictMode runs effects twice (mount → cleanup → mount) in development. The cleanup sets `aborted = true` and removes all layers added during that run (`loadedLayers`), so the second mount starts clean. The promise callback checks `aborted` and bails out if cleanup already ran.

**Dimension labels**: `DimensionLabels` listens for `pm:create`, `pm:edit`, `pm:drag`, `zoomend`, and a custom `shape:loaded` map event (fired by `GeomanControls` for each shape loaded from PocketBase). It renders the lengths of the first two sides of polygons and lines as `L.divIcon` markers. It also tracks `pm:drawstart`/`mousemove` to render live preview labels while a shape is being drawn. Distance labels intentionally always display metres; do not switch larger values to kilometres. Tuning constants at the top of `DimensionLabels.tsx`: `MIN_LABEL_SIDE_PX` (minimum pixel side length before a label appears), `MIN_LABEL_FONT_SIZE`/`MAX_LABEL_FONT_SIZE`/`LABEL_FONT_SCALE_DIVISOR` (font size scaling).

When refreshing labels for all shapes, do not iterate `layersRef.current` directly while calling `setLabels()`. `setLabels()` removes and re-adds entries in that same `Map`; mutating a `Map` during `Map.forEach()` can make iteration continue indefinitely. This is especially visible after address search selection because `SearchControl` calls `map.fitBounds()`, which triggers `zoomend`. Iterate over a snapshot instead:

```ts
for (const { layer } of [...layersRef.current.values()]) {
  setLabels(layer);
}
```

**Inter-component communication**: Components communicate via map events rather than props. `GeomanControls` fires `map.fire("shape:loaded", { layer })` which `DimensionLabels` consumes. UI overlays (`SearchControl`) call `stopImmediatePropagation` on mouse events to prevent Leaflet from intercepting clicks on their DOM nodes.

**Address search**: `SearchControl` geocodes via the Nominatim API (OpenStreetMap) and calls `map.fitBounds()` on the selected result. No API key required.

**Default map center**: Melbourne, AU (`-37.8136, 144.9631`), zoom 12.
