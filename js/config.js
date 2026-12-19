// Configuración central: Firebase Realtime Database, YouTube Data API v3 y Árbitro LAN/Cloud

const YOUTUBE_API_KEY = "AIzaSyAOhGMVHJXYoMtzozNw9c7lVZewl1F5zS4";
const LAN_SERVER_URL = "http://192.168.1.12:8765";
const LAN_HEALTH_TIMEOUT_MS = 1800;
const LAN_HEALTH_POLL_MS = 5000;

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

const karaokeRef = db.ref("karaoke");
const queueRef = db.ref("karaoke/queue");
const currentRef = db.ref("karaoke/current");
const commandRef = db.ref("karaoke/command");
const settingsRef = db.ref("karaoke/settings");

// Árbitro de sincronización LAN + Firebase
const KaraokeSync = (function () {
  const listeners = new Map();
  let lanReachable = false;
  let wanOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  let soloLocalManual = false;
  let transportMode = "cloud"; // "lan" | "cloud"
  let sseSource = null;
  let pollTimer = null;
  let lastCmdTs = 0;

  const cache = {
    current: null,
    queue: {},
    history: {},
    progress: null,
    settings: {
      autoStart: false,
      waitAudio: true,
      applauseAudio: true,
      audioVolume: 60,
      soloLocal: false
    },
    command: null,
    audioCommand: null
  };

  function emit(path, val) {
    const set = listeners.get(path);
    if (!set) return;
    const snap = { val: () => val };
    set.forEach((cb) => {
      try { cb(snap); } catch (e) {}
    });
  }

  function computeTransportMode() {
    transportMode = lanReachable ? "lan" : "cloud";
    emit("karaoke/syncStatus", getStatus());
  }

  function getStatus() {
    return {
      lanUrl: LAN_SERVER_URL,
      lanReachable,
      wanOnline,
      soloLocalManual,
      effectiveSoloLocal: soloLocalManual || !wanOnline,
      transportMode
    };
  }

  function applyLanSnapshot(state) {
    if (!state || typeof state !== "object") return;
    if (typeof state.soloLocal === "boolean") {
      soloLocalManual = state.soloLocal;
      cache.settings.soloLocal = state.soloLocal;
      emit("karaoke/settings/soloLocal", soloLocalManual);
    }
    if (state.settings && typeof state.settings === "object") {
      cache.settings = { ...cache.settings, ...state.settings };
      Object.entries(state.settings).forEach(([k, v]) => {
        emit(`karaoke/settings/${k}`, v);
      });
    }
    if ("current" in state) {
      cache.current = state.current || null;
      emit("karaoke/current", cache.current);
    }
    if ("queue" in state) {
      cache.queue = state.queue && typeof state.queue === "object" ? state.queue : {};
      emit("karaoke/queue", cache.queue);
    }
    if ("history" in state) {
      cache.history = state.history && typeof state.history === "object" ? state.history : {};
      emit("karaoke/history", cache.history);
    }
    if ("progress" in state) {
      cache.progress = state.progress || null;
      emit("karaoke/progress", cache.progress);
    }
    if (state.lastCommand && state.lastCommand.ts && state.lastCommand.ts > lastCmdTs) {
      lastCmdTs = state.lastCommand.ts;
      cache.command = state.lastCommand;
      emit("karaoke/command", state.lastCommand);
    }
    computeTransportMode();
  }

  function connectSSE() {
    if (typeof EventSource === "undefined") return;
    if (sseSource) return;
    try {
      sseSource = new EventSource(`${LAN_SERVER_URL}/api/events`);
      sseSource.addEventListener("state", (ev) => {
        try {
          applyLanSnapshot(JSON.parse(ev.data));
        } catch (e) {}
      });
      sseSource.addEventListener("command", (ev) => {
        try {
          const cmd = JSON.parse(ev.data);
          if (cmd && cmd.ts && cmd.ts > lastCmdTs) {
            lastCmdTs = cmd.ts;
            cache.command = cmd;
            emit("karaoke/command", cmd);
          }
        } catch (e) {}
      });
      sseSource.onerror = () => {
        try { sseSource.close(); } catch (e) {}
        sseSource = null;
      };
    } catch (e) {
      sseSource = null;
    }
  }

  async function checkLanHealth() {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), LAN_HEALTH_TIMEOUT_MS) : null;
    try {
      const res = await fetch(`${LAN_SERVER_URL}/health`, {
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (t) clearTimeout(t);
      const ok = res.ok;
      if (ok && !lanReachable) {
        lanReachable = true;
        connectSSE();
        try {
          const stRes = await fetch(`${LAN_SERVER_URL}/api/state`, { cache: "no-store" });
          if (stRes.ok) applyLanSnapshot(await stRes.json());
        } catch (e) {}
      } else {
        lanReachable = ok;
      }
    } catch (e) {
      if (t) clearTimeout(t);
      lanReachable = false;
    }
    computeTransportMode();
    return lanReachable;
  }

  async function checkWanHealth() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      wanOnline = false;
      computeTransportMode();
      return false;
    }
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2200) : null;
    try {
      await fetch("https://www.gstatic.com/generate_204", {
        mode: "no-cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (t) clearTimeout(t);
      wanOnline = true;
    } catch (e) {
      if (t) clearTimeout(t);
      wanOnline = false;
    }
    computeTransportMode();
    return wanOnline;
  }

  async function pushLanState(partial) {
    if (!lanReachable) return false;
    try {
      const res = await fetch(`${LAN_SERVER_URL}/api/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...partial,
          transportMode,
          soloLocal: soloLocalManual,
          wanOnline
        })
      });
      return res.ok;
    } catch (e) {
      lanReachable = false;
      computeTransportMode();
      return false;
    }
  }

  function bindFirebaseMirrors() {
    if (!HAS_FIREBASE) return;
    const paths = [
      "karaoke/current",
      "karaoke/queue",
      "karaoke/history",
      "karaoke/progress",
      "karaoke/command",
      "karaoke/audioCommand",
      "karaoke/settings/autoStart",
      "karaoke/settings/waitAudio",
      "karaoke/settings/applauseAudio",
      "karaoke/settings/audioVolume",
      "karaoke/settings/soloLocal"
    ];
    paths.forEach((p) => {
      db.ref(p).on("value", (snap) => {
        const val = snap.val();
        if (p === "karaoke/settings/soloLocal" && typeof val === "boolean") {
          soloLocalManual = val;
          cache.settings.soloLocal = val;
          pushLanState({ soloLocal: val });
        }
        emit(p, val);
      });
    });
  }

  function on(path, cb) {
    if (!listeners.has(path)) listeners.set(path, new Set());
    listeners.get(path).add(cb);
    if (path === "karaoke/syncStatus") cb({ val: () => getStatus() });
    if (path === "karaoke/settings/soloLocal") cb({ val: () => soloLocalManual });
  }

  async function setSoloLocal(enabled) {
    soloLocalManual = Boolean(enabled);
    cache.settings.soloLocal = soloLocalManual;
    computeTransportMode();
    await pushLanState({ soloLocal: soloLocalManual });
    if (HAS_FIREBASE && wanOnline) {
      db.ref("karaoke/settings/soloLocal").set(soloLocalManual).catch(() => {});
    }
  }

  async function setCurrent(song) {
    cache.current = song || null;
    emit("karaoke/current", cache.current);
    await pushLanState({ current: cache.current });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/current").set(cache.current).catch(() => {});
    }
  }

  async function setQueue(queueObj) {
    cache.queue = queueObj || {};
    emit("karaoke/queue", cache.queue);
    await pushLanState({ queue: cache.queue });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/queue").set(cache.queue).catch(() => {});
    }
  }

  async function pushQueueItem(item) {
    const key = "q_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    cache.queue = { ...(cache.queue || {}), [key]: item };
    emit("karaoke/queue", cache.queue);
    await pushLanState({ queue: cache.queue });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/queue").push(item).catch(() => {});
    }
  }

  async function removeQueueItem(key) {
    const next = { ...(cache.queue || {}) };
    delete next[key];
    cache.queue = next;
    emit("karaoke/queue", cache.queue);
    await pushLanState({ queue: cache.queue });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/queue/" + key).remove().catch(() => {});
    }
  }

  async function pushHistoryItem(item) {
    const key = "h_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    cache.history = { ...(cache.history || {}), [key]: item };
    emit("karaoke/history", cache.history);
    await pushLanState({ history: cache.history });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/history").push(item).catch(() => {});
    }
  }

  async function setProgress(prog) {
    cache.progress = prog || null;
    emit("karaoke/progress", cache.progress);
    await pushLanState({ progress: cache.progress });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/progress").set(cache.progress).catch(() => {});
    }
  }

  async function setSetting(key, val) {
    cache.settings[key] = val;
    emit(`karaoke/settings/${key}`, val);
    await pushLanState({ settings: { [key]: val } });
    if (HAS_FIREBASE && wanOnline) {
      return db.ref(`karaoke/settings/${key}`).set(val).catch(() => {});
    }
  }

  async function sendCommand(action, value = null) {
    const cmd = { action, value, ts: Date.now() };
    lastCmdTs = cmd.ts;
    cache.command = cmd;
    emit("karaoke/command", cmd);
    if (lanReachable) {
      try {
        await fetch(`${LAN_SERVER_URL}/api/command`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cmd)
        });
      } catch (e) {}
    }
    if (HAS_FIREBASE && wanOnline) {
      return db.ref("karaoke/command").set(cmd).catch(() => {});
    }
  }

  async function fetchLocalCatalog() {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2000) : null;
    try {
      const res = await fetch(`${LAN_SERVER_URL}/catalog.json`, {
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (t) clearTimeout(t);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (e) {
      if (t) clearTimeout(t);
      return [];
    }
  }

  function start() {
    bindFirebaseMirrors();
    checkLanHealth();
    checkWanHealth();
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        checkLanHealth();
        checkWanHealth();
      }, LAN_HEALTH_POLL_MS);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => { wanOnline = true; checkWanHealth(); });
      window.addEventListener("offline", () => { wanOnline = false; computeTransportMode(); });
    }
  }

  return {
    start,
    on,
    getStatus,
    checkLanHealth,
    checkWanHealth,
    setSoloLocal,
    setCurrent,
    setQueue,
    pushQueueItem,
    removeQueueItem,
    pushHistoryItem,
    setProgress,
    setSetting,
    sendCommand,
    fetchLocalCatalog
  };
})();

window.KaraokeSync = KaraokeSync;
KaraokeSync.start();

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