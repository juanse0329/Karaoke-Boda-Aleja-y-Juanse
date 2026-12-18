// 3 API Keys de YouTube (reemplaza las keys 2 y 3 con las de tus otros proyectos en Google Cloud)
const YOUTUBE_API_KEYS = [
  "AIzaSyAOhGMVHJXYoMtzozNw9c7lVZewl1F5zS4",
  "TU_SEGUNDA_YOUTUBE_API_KEY",
  "TU_TERCERA_YOUTUBE_API_KEY"
];
const YOUTUBE_API_KEY = YOUTUBE_API_KEYS[0];

// Servidor local en el PC TV sirviendo D:\KaraokeBoda\Videos\ y su catálogo JSON
const LOCAL_LIBRARY_CONFIG = {
  baseUrl: "http://localhost:8765",
  catalogEndpoint: "http://localhost:8765/catalog.json"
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
  typeof firebase !== "undefined" &&
  typeof firebase.database === "function";

if (HAS_FIREBASE) {
  if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
  db = firebase.database();
} else {
  const fakeRef = () => ({
    on: (_e, cb) => typeof cb === "function" && cb({ val: () => null }),
    once: () => Promise.resolve({ val: () => null }),
    push: () => Promise.resolve(),
    set: () => Promise.resolve(),
    update: () => Promise.resolve(),
    remove: () => Promise.resolve()
  });
  db = { ref: fakeRef };
}

function saveCache(key, data) {
  try { localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data })); } catch (e) {}
}

function loadCache(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).data : null;
  } catch (e) { return null; }
}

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

  if (updateUrl && window.history?.pushState) {
    const targetUrl = normalized === "guest" ? window.location.pathname : `?modo=${normalized}`;
    try { window.history.pushState({ modo: normalized }, "", targetUrl); } catch (e) {}
  }

  ["view-tv", "view-teleprompter", "view-guest", "view-admin"].forEach((id) => {
    document.getElementById(id)?.classList.add("hidden");
  });

  if (normalized === "tv") {
    document.getElementById("view-tv")?.classList.remove("hidden");
    initTV?.();
  } else if (normalized === "teleprompter") {
    document.getElementById("view-teleprompter")?.classList.remove("hidden");
    initTeleprompter?.();
  } else if (normalized === "admin") {
    document.getElementById("view-admin")?.classList.remove("hidden");
    initAdmin?.();
  } else {
    document.getElementById("view-guest")?.classList.remove("hidden");
    initGuest?.();
  }
}

window.setAppModeView = setAppModeView;
window.addEventListener("popstate", () => setAppModeView(new URLSearchParams(window.location.search).get("modo") || "guest", false));
window.addEventListener("DOMContentLoaded", () => setAppModeView(APP_MODE, false));
