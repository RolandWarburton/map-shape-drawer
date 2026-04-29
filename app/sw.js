// Service worker for caching Google Maps satellite tiles.
//
// Intercept requests to tile.googleapis.com
// and serves them from storage cache.
//
// Two caches are maintained in parallel:
//   - CACHE_NAME      – stores the actual tile Response bodies
//   - META_CACHE_NAME – stores lightweight metadata (X-Last-Used, X-Size) for
//                       each tile, used to drive LRU eviction without having to
//                       open the full tile responses
//
// Eviction policy: LRU cull runs after every new tile is stored. Tiles older
// than MAX_AGE_MS are treated as stale and re-fetched regardless of the LRU
// cap. Total cache size is capped at MAX_CACHE_BYTES.

const CACHE_NAME = "map-tiles-v1";
const META_CACHE_NAME = "map-tiles-meta-v1";
const TILE_ORIGIN = "https://tile.googleapis.com";
const MAX_AGE_MS = 50 * 24 * 60 * 60 * 1000;
const MAX_CACHE_BYTES = 100 * 1024 * 1024;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener(
  "activate",
  (event) => event.waitUntil(self.clients.claim()),
);

// Intercept fetch requests
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== TILE_ORIGIN) return;
  event.respondWith(handleTile(event.request, url));
});

async function handleTile(request, url) {
  const cacheKey = url.origin + url.pathname;
  const [cache, metaCache] = await Promise.all([
    caches.open(CACHE_NAME),
    caches.open(META_CACHE_NAME),
  ]);
  const cached = await cache.match(cacheKey);

  if (cached) {
    const cachedAt = parseInt(cached.headers.get("X-Cached-At") ?? "0");
    if (Date.now() - cachedAt < MAX_AGE_MS) {
      const meta = await metaCache.match(cacheKey);
      const size = meta?.headers.get("X-Size") ?? "0";
      // fire-and-forget: update last-used timestamp
      metaCache.put(
        cacheKey,
        new Response(null, {
          headers: { "X-Last-Used": Date.now().toString(), "X-Size": size },
        }),
      );
      return cached;
    }
    await Promise.all([cache.delete(cacheKey), metaCache.delete(cacheKey)]);
  }

  const response = await fetch(request.url);
  if (response.ok) {
    const body = await response.arrayBuffer();
    const headers = new Headers(response.headers);
    headers.set("X-Cached-At", Date.now().toString());
    await cache.put(
      cacheKey,
      new Response(body.slice(0), { status: response.status, headers }),
    );
    await metaCache.put(
      cacheKey,
      new Response(null, {
        headers: {
          "X-Last-Used": Date.now().toString(),
          "X-Size": body.byteLength.toString(),
        },
      }),
    );
    cullIfNeeded(cache, metaCache);
    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  }
  return response;
}

async function cullIfNeeded(cache, metaCache) {
  const keys = await metaCache.keys();
  const entries = (await Promise.all(
    keys.map(async (req) => {
      const res = await metaCache.match(req);
      if (!res) return null;
      return {
        key: req.url,
        lastUsed: parseInt(res.headers.get("X-Last-Used") ?? "0"),
        size: parseInt(res.headers.get("X-Size") ?? "0"),
      };
    }),
  )).filter(Boolean);

  const totalSize = entries.reduce((sum, e) => sum + e.size, 0);
  if (totalSize <= MAX_CACHE_BYTES) return;

  // Evict least-recently-used first
  entries.sort((a, b) => a.lastUsed - b.lastUsed);
  let remaining = totalSize;
  for (const entry of entries) {
    if (remaining <= MAX_CACHE_BYTES) break;
    await Promise.all([cache.delete(entry.key), metaCache.delete(entry.key)]);
    remaining -= entry.size;
  }
}
