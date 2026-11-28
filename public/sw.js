/* Gena service worker: offline app shell + runtime cache for same-origin GET.
   Agent calls are cross-origin POST — they pass through untouched. */
const CACHE = "gena-cache-v0.2.114";
const CORE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-dark.svg",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-dark-192.png",
  "./icon-dark-512.png",
  "./fsvibe-logo.svg",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      // Не cache.addAll: он берёт ответы из HTTP-кэша браузера, а GitHub Pages
      // отдаёт index.html с max-age=600 — precache впитывал старый HTML, и
      // после перезагрузки сверка видела «другую сборку». reload — всегда сеть.
      Promise.all(
        CORE.map((url) =>
          fetch(url, { cache: "reload" })
            .then((res) => (res.ok ? cache.put(url, res) : undefined))
            .catch(() => undefined),
        ),
      ),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Сверка сборки (bundle-version.ts) добавляет ?bundle-check=<ts>:
  // ей нужен настоящий ответ сети, а не копия из Cache API.
  if (url.searchParams.has("bundle-check")) {
    event.respondWith(fetch(req, { cache: "no-store" }));
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      // no-store: GitHub Pages отдаёт index.html с max-age=600, и обычный fetch
      // возвращал старый HTML со ссылкой на старый бандл — «обновление» доезжало
      // только через 10 минут. Навигацию всегда берём из сети.
      fetch(req, { cache: "no-store" })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
          return res;
        })
        .catch(() => caches.match("./index.html")),
    );
    return;
  }

  // Активы: отдаём из кэша, параллельно тихо обновляем из сети
  // (stale-while-revalidate) — обновления иконки/сборки подхватываются
  // на следующей загрузке, а не «залипают» навсегда.
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      });
      if (cached) {
        network.catch(() => undefined);
        return cached;
      }
      return network;
    }),
  );
});
