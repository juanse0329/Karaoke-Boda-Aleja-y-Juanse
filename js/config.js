// Configuración central de Firebase Realtime Database y YouTube Data API v3

const YOUTUBE_API_KEYS = [
  "AIzaSyAOhGMVHJXYoMtzozNw9c7lVZewl1F5zS4",
  "TU_SEGUNDA_YOUTUBE_API_KEY",
  "TU_TERCERA_YOUTUBE_API_KEY"
];
const YOUTUBE_API_KEY = YOUTUBE_API_KEYS[0];

const LOCAL_LIBRARY_CONFIG = {
  enabled: true,
  baseUrl: "http://127.0.0.1:8787",
  catalogEndpoint: "http://127.0.0.1:8787/catalog.json"
};

const AUDIO_PATHS = {
  wait: "sounds/espera.mp3",
  applause: "sounds/aplausos.mp3"
};

const firebaseConfig = {
  apiKey: "AIzaSyCogxhMW9aVubE4VqE5ZzWQxrxF-vQrj3o",
  authDomain: "karaoke-boda-71d3a.firebaseapp.com",
  databaseURL: "https://karaoke-boda-71d3a-default-rtdb.firebaseio.com",
  projectId: "karaoke-boda-71d3a",
  storageBucket: "karaoke-boda-71d3a.firebasestorage.app",
  messagingSenderId: "722321615494",
  appId: "1:722321615494:web:41b357853cd2651e903f07"
};

let db;
const HAS_FIREBASE =
  Boolean(firebaseConfig.apiKey) &&
  !firebaseConfig.apiKey.includes("TU_FIREBASE") &&
  typeof firebase !== "undefined" &&
  typeof firebase.database === "function";

if (HAS_FIREBASE) {
  if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
  }
  db = firebase.database();
} else {
  console.warn("Modo vista previa activo: falta configurar Firebase.");
  const fakeRef = () => ({
    on: (evt, cb) => {
      if (typeof cb === "function") cb({ val: () => null });
    },
    once: () => Promise.resolve({ val: () => null }),
    push: () => Promise.resolve(),
    set: () => Promise.resolve(),
    update: () => Promise.resolve(),
    remove: () => Promise.resolve()
  });
  db = { ref: fakeRef };
}

function saveCache(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), value }));
  } catch (e) {}
}

function loadCache(key, maxAgeMs = 86400000) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (Date.now() - (parsed.ts || 0)) > maxAgeMs) return null;
    return parsed.value;
  } catch (e) {
    return null;
  }
}

const karaokeRef = db.ref("karaoke");
const queueRef = db.ref("karaoke/queue");
const currentRef = db.ref("karaoke/current");
const commandRef = db.ref("karaoke/command");
const settingsRef = db.ref("karaoke/settings");

(function createParticles() {
  const container = document.getElementById("particlesContainer");
  if (!container) return;
  for (let i = 0; i < 18; i++) {
    const p = document.createElement("div");
    p.className = "particle";
    p.style.left = Math.random() * 100 + "%";
    p.style.animationDelay = Math.random() * 12 + "s";
    p.style.animationDuration = (9 + Math.random() * 9) + "s";
    container.appendChild(p);
  }
})();

const urlParams = new URLSearchParams(window.location.search);
let APP_MODE = urlParams.get("modo") || "guest";

function setAppModeView(mode, updateUrl = true) {
  const normalized = ["tv", "teleprompter", "admin", "guest"].includes(mode) ? mode : "guest";
  APP_MODE = normalized;

  if (updateUrl && window.history && typeof window.history.pushState === "function") {
    const targetUrl = normalized === "guest" ? window.location.pathname : `?modo=${normalized}`;
    try {
      window.history.pushState({ modo: normalized }, "", targetUrl);
    } catch (e) {}
  }

  ["view-tv", "view-teleprompter", "view-guest", "view-admin"].forEach((id) => {
    document.getElementById(id)?.classList.add("hidden");
  });

  if (normalized === "tv") {
    document.getElementById("view-tv")?.classList.remove("hidden");
    if (typeof initTV === "function") initTV();
  } else if (normalized === "teleprompter") {
    document.getElementById("view-teleprompter")?.classList.remove("hidden");
    if (typeof initTeleprompter === "function") initTeleprompter();
  } else if (normalized === "admin") {
    document.getElementById("view-admin")?.classList.remove("hidden");
    if (typeof initAdmin === "function") initAdmin();
  } else {
    document.getElementById("view-guest")?.classList.remove("hidden");
    if (typeof initGuest === "function") initGuest();
  }
}

window.setAppModeView = setAppModeView;

window.addEventListener("popstate", () => {
  const p = new URLSearchParams(window.location.search);
  setAppModeView(p.get("modo") || "guest", false);
});

window.addEventListener("DOMContentLoaded", () => {
  setAppModeView(APP_MODE, false);
});
