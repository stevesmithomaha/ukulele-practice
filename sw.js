const CACHE = "ukulele-practice-v2";

const FILES = [
  "./",
  "./index.html",
  "./favicon.svg",
  "./manifest.webmanifest",
  "./css/styles.css",
  "./js/app.js",
  "./js/logic.js",
  "./data/plan.json",
  "./data/songs.json",
  "./data/drills.json",
  "./data/tips.md",
  "./data/credits.md",
  "./data/dedication.json",
  "./data/chords.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === "navigate") {
      const home = (await cache.match("./index.html")) || (await cache.match("./"));
      if (home) return home;
    }
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});
