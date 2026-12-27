/* 우리들의 다정한 명언일력 — Service Worker (앱 껍데기 캐시 + 사람별 시간 Web Push) */

const CACHE_NAME = "daily-quote-v8";

const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-512-maskable.png",
  "./art-asong-morning.jpg",
  "./art-asong-walk.jpg",
  "./art-garden.jpg",
  "./art-twilight.jpg",
  "./art-ocean.jpg",
  "./art-cafe.jpg",
  "./bgm.mp3",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((p) => new URL(p, self.registration.scope).href)))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API·폰트 등 외부 요청은 그대로 통과

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((hit) => hit || caches.match(new URL("./index.html", self.registration.scope).href))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

/* ---------- Web Push ---------- */

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    try {
      data = { body: event.data ? event.data.text() : "" };
    } catch (_) {
      data = {};
    }
  }

  const title = data.title || "우리들의 다정한 명언일력";
  const baseBody = data.body || "오늘의 한 장이 도착했어요 ☀️";
  const body = data.footer ? `${baseBody}\n${data.footer}` : baseBody;
  const options = {
    body,
    icon: new URL("./icon-192.png", self.registration.scope).href,
    badge: new URL("./icon-192.png", self.registration.scope).href,
    tag: data.tag || "daily-quote",
    renotify: true,
    data: { url: data.url || "./", date: data.date || "", quoteKey: data.quoteKey || "" },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const scope = self.registration.scope;
  const target = new URL((event.notification.data && event.notification.data.url) || "./", scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && client.url.startsWith(scope) && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    })
  );
});
