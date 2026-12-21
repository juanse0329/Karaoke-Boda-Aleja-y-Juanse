const CACHE_NAME = "karaoke-aj-v19";

// Imágenes y fuente locales: se guardan al instalar para que la pantalla se vea bien aunque falle el internet
const PRECACHE = [
  "Font/RhymeTH.otf",
  "Footage/rama-arriba.webp",
  "Footage/rama-abajo.webp",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "Ilustraciones/Aleja Cantando.webp",
  "Ilustraciones/Aleja Felicitaciones.webp",
  "Ilustraciones/Aleja Microfono.webp",
  "Ilustraciones/Aleja Pensando.webp",
  "Ilustraciones/Haru Aullando.webp",
  "Ilustraciones/Haru Dos Patas.webp",
  "Ilustraciones/Haru Pensando.webp",
  "Ilustraciones/Haru Sentada.webp",
  "Ilustraciones/Haru Tapandose.webp",
  "Ilustraciones/Juanse Aplaudiendo.webp",
  "Ilustraciones/Juanse Pensando.webp",
  "Ilustraciones/Juanse Tapando los oidos.webp",
  "Ilustraciones/Juanse Tecnico.webp",
  "Ilustraciones/Juanse Tu turno.webp"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(PRECACHE.map((u) => cache.add(u).catch(() => {})))
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  // Audio/video y peticiones con Range se dejan al navegador (el caché no soporta bien el seek)
  if (event.request.headers.has("range")) return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (/\.(mp3|mp4|webm|m4v|mov|mkv)$/i.test(url.pathname)) return;

  // Network-first para HTML, JS y CSS para evitar scripts viejos
  if (
    event.request.mode === "navigate" ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith(".json")
  ) {
    event.respondWith(
      fetch(event.request).then((res) => {
        // El catálogo se guarda para poder buscar aunque se caiga el internet
        if (res && res.ok && url.pathname.endsWith(".json")) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
