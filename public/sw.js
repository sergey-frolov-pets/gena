/* Gena service worker: offline app shell + runtime cache for same-origin GET.
   Agent calls are cross-origin POST — they pass through untouched. */
const CACHE = "gena-cache-v0.2.206";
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

/* ---------------------------------------------------------------- Web Push --
   Payload приходит с сервера и содержит только тип события и имя диалога
   или проекта — текст сообщений в push не уходит никогда. Здесь только показ
   уведомления и переход в нужный диалог по клику. */

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Gena";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    tag: typeof data.tag === "string" && data.tag ? data.tag : "gena",
    renotify: false,
    icon: "./icon-192.png",
    badge: "./icon-192.png",
    data: { url: typeof data.url === "string" && data.url ? data.url : "./#/chat" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    (event.notification.data && event.notification.data.url) || "./#/chat",
    self.location.origin,
  ).href;
  // Открытая вкладка Gena: фокусируем её и переводим на нужный диалог.
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const own = windows.find((client) => client.url.startsWith(self.location.origin));
      if (own) {
        await own.focus();
        if ("navigate" in own) {
          try {
            await own.navigate(target);
          } catch {
            // Вкладку успели закрыть — ниже откроем новую.
          }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
