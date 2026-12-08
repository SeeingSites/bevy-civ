// Bevy Civ's service worker: keeps the whole game (page, WebAssembly, art and sound) on the device,
// so it starts without a connection and can be installed as an app. Online play still needs the
// network; its requests (/api/) always go to the server.
//
// scripts/build-web.sh stamps each build into VERSION and lists the build's files in precache.json.
// A new build installs beside the old one and takes over once every tab of the old one is closed,
// so a running game never mixes files from two builds.
const VERSION = "__BUILD__";
const CACHE = `bevy-civ-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const files = await (await fetch("precache.json", { cache: "no-store" })).json();
    const cache = await caches.open(CACHE);
    await cache.addAll(files.map((f) => new Request(f, { cache: "reload" })));
  })());
});

// The page's "Update now": the new build takes over at once (the page then reloads).
self.addEventListener("message", (event) => {
  if (event.data === "update-now") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("bevy-civ-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    // The page: the newest from the network when there is one (invitation links keep their
    // ?join=), else the copy kept with this build.
    // (Kept as "./": the host redirects index.html there, and a redirected answer cannot be a page.)
    event.respondWith(fetch(request).catch(async () => (await caches.match("./", { ignoreSearch: true })) || Response.error()));
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  })());
});

// "Your move" (worker/push.js): a push carries no message, only the news that a game this browser
// asked about has passed to its player.
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("Bevy Civ: your move", {
    body: "It is your move in an online game.",
    icon: "icon-192.png",
    badge: "favicon-32.png",
    tag: "your-move",
    renotify: true,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // A tab already on the start screen shows the move after a refresh; one in a game is left be.
    if (open.length) return open[0].focus();
    return self.clients.openWindow("./");
  })());
});
