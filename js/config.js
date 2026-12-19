// Configuración central: Firebase Realtime Database, YouTube Data API v3 y Árbitro LAN/Cloud (100% MANUAL)

const YOUTUBE_API_KEY = "AIzaSyAOhGMVHJXYoMtzozNw9c7lVZewl1F5zS4";
const DEFAULT_LAN_SERVER_URL = "https://10.144.249.234:8443";
const LAN_URL_STORAGE_KEY = "karaoke_lan_server_url_v1";

function normalizeLanUrl(rawUrl) {
  let clean = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return DEFAULT_LAN_SERVER_URL;
  if (!/^https?:\/\//i.test(clean)) clean = "https://" + clean;
  if (/:8443(\/|$)/i.test(clean) || (typeof window !== "undefined" && window.location && window.location.protocol === "https:")) {
    clean = clean.replace(/^http:\/\//i, "https://");
  }
  return clean;
}

function getLanServerUrl() {
  try {
    const p = new URLSearchParams(window.location.search);
    const fromQuery = p.get("lan") || p.get("lanUrl");
    if (fromQuery) {
      const normalized = normalizeLanUrl(fromQuery);
      localStorage.setItem(LAN_URL_STORAGE_KEY, normalized);
      return normalized;
    }
    const saved = localStorage.getItem(LAN_URL_STORAGE_KEY);
    if (saved) return normalizeLanUrl(saved);
  } catch (e) {}
  return normalizeLanUrl(DEFAULT_LAN_SERVER_URL);
}

let LAN_SERVER_URL = getLanServerUrl();

function setLanServerUrl(nextUrl) {
  LAN_SERVER_URL = normalizeLanUrl(nextUrl);
  try { localStorage.setItem(LAN_URL_STORAGE_KEY, LAN_SERVER_URL); } catch (e) {}
  return LAN_SERVER_URL;
}

function normalizeLocalMediaUrl(rawUrl, file = "") {
  const baseUrl = getLanServerUrl();
  let url = String(rawUrl || "").trim();
  if (!url && file) {
    url = `${baseUrl}/videos/${encodeURIComponent(String(file))}`;
  }
  if (url && /^http:\/\//i.test(url)) {
    if (baseUrl.startsWith("https://") || (typeof window !== "undefined" && window.location.protocol === "https:")) {
      url = url.replace(/^http:\/\//i, "https://");
    }
  }
  return url;
}

window.getLanServerUrl = getLanServerUrl;
window.setLanServerUrl = setLanServerUrl;
window.normalizeLocalMediaUrl = normalizeLocalMediaUrl;

const LAN_HEALTH_TIMEOUT_MS = 1800;
const PROGRESS_PUSH_MIN_MS = 2500;
const LAN_FAILURE_COOLDOWN_MS = 12000;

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

function normalizeMediaText(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\.(mp4|webm|m4v|mov|mkv)$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

window.normalizeMediaText = normalizeMediaText;

// Transporte: "cloud" (Híbrido/Nube) | "lan" (Emergencia sin internet / Solo local)
const KaraokeSync = (function () {
  const listeners = new Map();
  const MODE_STORAGE_KEY = "karaoke_manual_mode_v1";

  let manualMode = (() => {
    try {
      const saved = localStorage.getItem(MODE_STORAGE_KEY);
      return saved === "lan" ? "lan" : "cloud";
    } catch (e) {
      return "cloud";
    }
  })();

  let lanReachable = false;
  let wanOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  let soloLocalManual = manualMode === "lan";

  let healthInFlight = null;
  let pushInFlight = false;
  let pendingLanPatch = null;
  let lanCooldownUntil = 0;

  let sseSource = null;
  let sseReconnectTimer = null;
  let sseBackoffMs = 4000;
  let sseConnecting = false;

  let lastProgressPushTs = 0;
  let lastCmdTs = 0;
  let lastStatusSignature = "";
  let started = false;
  let applyingRemoteMode = false;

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
      soloLocal: manualMode === "lan"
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

  function getStatus() {
    const isLan = manualMode === "lan";
    return {
      lanUrl: getLanServerUrl(),
      manualMode,
      lanReachable,
      wanOnline,
      soloLocalManual: isLan,
      effectiveSoloLocal: isLan || !wanOnline,
      hybridSearchEnabled: !isLan && wanOnline,
      transportMode: manualMode
    };
  }

  function emitStatusIfChanged() {
    const st = getStatus();
    const sig = `${st.lanUrl}|${st.manualMode}|${st.lanReachable}|${st.wanOnline}`;
    if (sig !== lastStatusSignature) {
      lastStatusSignature = sig;
      emit("karaoke/syncStatus", st);
    }
  }

  function closeSSE() {
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (sseSource) {
      try { sseSource.close(); } catch (e) {}
      sseSource = null;
    }
    sseConnecting = false;
  }

  function scheduleSSEReconnect() {
    if (manualMode !== "lan" || sseReconnectTimer) return;
    const wait = Math.max(sseBackoffMs, Math.max(0, lanCooldownUntil - Date.now()));
    sseBackoffMs = Math.min(25000, Math.round(sseBackoffMs * 1.8));
    sseReconnectTimer = setTimeout(() => {
      sseReconnectTimer = null;
      connectSSE();
    }, wait || 4000);
  }

  function connectSSE() {
    if (manualMode !== "lan" || typeof EventSource === "undefined") return;
    if (sseSource || sseConnecting) return;
    if (Date.now() < lanCooldownUntil) {
      scheduleSSEReconnect();
      return;
    }

    const baseUrl = getLanServerUrl();
    sseConnecting = true;
    try {
      const es = new EventSource(`${baseUrl}/api/events`);
      sseSource = es;

      es.onopen = () => {
        sseConnecting = false;
        sseBackoffMs = 4000;
        lanCooldownUntil = 0;
        lanReachable = true;
        emitStatusIfChanged();
      };

      es.addEventListener("state", (ev) => {
        try {
          applyLanSnapshot(JSON.parse(ev.data), true);
        } catch (e) {}
      });

      es.addEventListener("command", (ev) => {
        try {
          const cmd = JSON.parse(ev.data);
          if (cmd && cmd.ts && cmd.ts > lastCmdTs) {
            lastCmdTs = cmd.ts;
            cache.command = cmd;
            emit("karaoke/command", cmd);
          }
        } catch (e) {}
      });

      es.onerror = () => {
        sseConnecting = false;
        try { es.close(); } catch (e) {}
        if (sseSource === es) sseSource = null;
        lanReachable = false;
        lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
        emitStatusIfChanged();
        scheduleSSEReconnect();
      };
    } catch (e) {
      sseConnecting = false;
      sseSource = null;
      lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
      scheduleSSEReconnect();
    }
  }

  function applyLanSnapshot(state, fromSSE = false) {
    if (!state || typeof state !== "object") return;

    if (state.settings && typeof state.settings === "object") {
      Object.entries(state.settings).forEach(([k, v]) => {
        if (k === "soloLocal") return;
        if (cache.settings[k] !== v) {
          cache.settings[k] = v;
          emit(`karaoke/settings/${k}`, v);
        }
      });
    }

    if ("current" in state) {
      const nextCur = state.current || null;
      const prevId = cache.current ? (cache.current.videoId || cache.current.localUrl || cache.current.file || "") : "";
      const nextId = nextCur ? (nextCur.videoId || nextCur.localUrl || nextCur.file || "") : "";
      cache.current = nextCur;
      if (!fromSSE || prevId !== nextId || !nextCur) {
        emit("karaoke/current", cache.current);
      }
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
  }

  async function checkLanHealth(force = false) {
    if (!force && Date.now() < lanCooldownUntil) {
      lanReachable = false;
      emitStatusIfChanged();
      return false;
    }
    if (healthInFlight) return healthInFlight;
    const baseUrl = getLanServerUrl();
    healthInFlight = (async () => {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), LAN_HEALTH_TIMEOUT_MS) : null;
      try {
        const res = await fetch(`${baseUrl}/health`, {
          cache: "no-store",
          signal: ctrl ? ctrl.signal : undefined
        });
        if (t) clearTimeout(t);
        lanReachable = Boolean(res && res.ok);
        if (lanReachable) {
          lanCooldownUntil = 0;
          if (manualMode === "lan") connectSSE();
        } else {
          lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
        }
      } catch (e) {
        if (t) clearTimeout(t);
        lanReachable = false;
        lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
      }
      emitStatusIfChanged();
      return lanReachable;
    })().finally(() => {
      healthInFlight = null;
    });
    return healthInFlight;
  }

  async function flushLanPatch(patch) {
    const baseUrl = getLanServerUrl();
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2200) : null;
    try {
      const res = await fetch(`${baseUrl}/api/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          ...patch,
          transportMode: "lan",
          soloLocal: true,
          wanOnline
        })
      });
      if (t) clearTimeout(t);
      if (!res.ok) throw new Error("HTTP " + res.status);
      lanReachable = true;
      lanCooldownUntil = 0;
      emitStatusIfChanged();
      return true;
    } catch (e) {
      if (t) clearTimeout(t);
      lanReachable = false;
      lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
      closeSSE();
      emitStatusIfChanged();
      scheduleSSEReconnect();
      return false;
    }
  }

  async function pushLanState(partial) {
    if (manualMode !== "lan") return false;
    if (Date.now() < lanCooldownUntil && !("soloLocal" in partial)) return false;

    if (pushInFlight) {
      pendingLanPatch = { ...(pendingLanPatch || {}), ...partial };
      return false;
    }

    pushInFlight = true;
    let nextPatch = partial;
    let ok = false;
    try {
      while (nextPatch && manualMode === "lan") {
        ok = await flushLanPatch(nextPatch);
        if (!ok) {
          pendingLanPatch = null;
          break;
        }
        nextPatch = pendingLanPatch;
        pendingLanPatch = null;
      }
    } finally {
      pushInFlight = false;
    }
    return ok;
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
      "karaoke/settings/audioVolume"
    ];
    paths.forEach((p) => {
      db.ref(p).on("value", (snap) => {
        if (manualMode === "lan") return;
        emit(p, snap.val());
      });
    });

    db.ref("karaoke/settings/manualMode").on("value", (snap) => {
      const remoteMode = snap.val();
      if (remoteMode !== "lan" && remoteMode !== "cloud") return;
      if (remoteMode === manualMode || applyingRemoteMode) return;
      applyingRemoteMode = true;
      setMode(remoteMode, { fromRemote: true, preservePlayback: true }).finally(() => {
        applyingRemoteMode = false;
      });
    });
  }

  function on(path, cb) {
    if (!listeners.has(path)) listeners.set(path, new Set());
    listeners.get(path).add(cb);
    if (path === "karaoke/syncStatus") cb({ val: () => getStatus() });
    if (path === "karaoke/settings/soloLocal") cb({ val: () => manualMode === "lan" });
  }

  async function setMode(nextMode, opts = {}) {
    const mode = nextMode === "lan" ? "lan" : "cloud";
    const fromRemote = Boolean(opts && opts.fromRemote);
    const preservePlayback = opts && opts.preservePlayback !== false;
    manualMode = mode;
    soloLocalManual = mode === "lan";
    cache.settings.soloLocal = soloLocalManual;
    try { localStorage.setItem(MODE_STORAGE_KEY, mode); } catch (e) {}

    if (!fromRemote && HAS_FIREBASE) {
      db.ref("karaoke/settings/manualMode").set(mode).catch(() => {});
    }

    if (mode === "lan") {
      lanCooldownUntil = 0;
      pendingLanPatch = null;
      await checkLanHealth(true);
      if (lanReachable) {
        connectSSE();
        try {
          const baseUrl = getLanServerUrl();
          const stRes = await fetch(`${baseUrl}/api/state`, { cache: "no-store" });
          if (stRes.ok) {
            const snapState = await stRes.json();
            if (preservePlayback && cache.current && !snapState.current) {
              delete snapState.current;
            }
            if (preservePlayback && cache.queue && Object.keys(cache.queue).length && (!snapState.queue || !Object.keys(snapState.queue).length)) {
              delete snapState.queue;
            }
            applyLanSnapshot(snapState, false);
          }
        } catch (e) {}
      }
    } else {
      closeSSE();
      pendingLanPatch = null;
      if (HAS_FIREBASE && !preservePlayback) {
        db.ref("karaoke").once("value").then((snap) => {
          const data = snap.val();
          if (!data) return;
          if ("current" in data) emit("karaoke/current", data.current || null);
          if ("queue" in data) emit("karaoke/queue", data.queue || {});
          if ("history" in data) emit("karaoke/history", data.history || {});
          if ("progress" in data) emit("karaoke/progress", data.progress || null);
          if (data.settings) {
            Object.entries(data.settings).forEach(([k, v]) => emit(`karaoke/settings/${k}`, v));
          }
        }).catch(() => {});
      }
    }

    emit("karaoke/settings/soloLocal", soloLocalManual);
    emitStatusIfChanged();
    return getStatus();
  }

  async function setSoloLocal(enabled) {
    return setMode(enabled ? "lan" : "cloud", { preservePlayback: true });
  }

  async function setCurrent(song) {
    cache.current = song || null;
    emit("karaoke/current", cache.current);
    if (manualMode === "lan") {
      await pushLanState({ current: cache.current });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/current").set(cache.current).catch(() => {});
  }

  async function setQueue(queueObj) {
    cache.queue = queueObj || {};
    emit("karaoke/queue", cache.queue);
    if (manualMode === "lan") {
      await pushLanState({ queue: cache.queue });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/queue").set(cache.queue).catch(() => {});
  }

  async function pushQueueItem(item) {
    const key = "q_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    cache.queue = { ...(cache.queue || {}), [key]: item };
    emit("karaoke/queue", cache.queue);
    if (manualMode === "lan") {
      await pushLanState({ queue: cache.queue });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/queue").push(item).catch(() => {});
  }

  async function removeQueueItem(key) {
    const next = { ...(cache.queue || {}) };
    delete next[key];
    cache.queue = next;
    emit("karaoke/queue", cache.queue);
    if (manualMode === "lan") {
      await pushLanState({ queue: cache.queue });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/queue/" + key).remove().catch(() => {});
  }

  async function pushHistoryItem(item) {
    const key = "h_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    cache.history = { ...(cache.history || {}), [key]: item };
    emit("karaoke/history", cache.history);
    if (manualMode === "lan") {
      await pushLanState({ history: cache.history });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/history").push(item).catch(() => {});
  }

  async function setProgress(prog) {
    cache.progress = prog || null;
    emit("karaoke/progress", cache.progress);
    const now = Date.now();
    if (prog && now - lastProgressPushTs < PROGRESS_PUSH_MIN_MS) return;
    lastProgressPushTs = now;
    if (manualMode === "lan") {
      if (lanReachable && now >= lanCooldownUntil) {
        await pushLanState({ progress: cache.progress });
      }
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/progress").set(cache.progress).catch(() => {});
  }

  async function setSetting(key, val) {
    cache.settings[key] = val;
    emit(`karaoke/settings/${key}`, val);
    if (manualMode === "lan") {
      await pushLanState({ settings: { [key]: val } });
      return;
    }
    if (HAS_FIREBASE) return db.ref(`karaoke/settings/${key}`).set(val).catch(() => {});
  }

  async function sendCommand(action, value = null) {
    const cmd = { action, value, ts: Date.now() };
    lastCmdTs = cmd.ts;
    cache.command = cmd;
    emit("karaoke/command", cmd);
    if (manualMode === "lan") {
      if (!lanReachable || Date.now() < lanCooldownUntil) return;
      try {
        const baseUrl = getLanServerUrl();
        await fetch(`${baseUrl}/api/command`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cmd)
        });
      } catch (e) {}
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/command").set(cmd).catch(() => {});
  }

  async function fetchLocalCatalog(queryText = "") {
    const baseUrl = getLanServerUrl();
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    try {
      const res = await fetch(`${baseUrl}/catalog.json`, {
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (t) clearTimeout(t);
      if (!res.ok) return [];
      const data = await res.json();
      const list = Array.isArray(data) ? data : (Array.isArray(data.videos) ? data.videos : []);
      const normalizedList = list.map((item) => ({
        ...item,
        url: normalizeLocalMediaUrl(item.url || item.localUrl || "", item.file || ""),
        localUrl: normalizeLocalMediaUrl(item.localUrl || item.url || "", item.file || "")
      }));
      const q = normalizeMediaText(queryText);
      if (!q) return normalizedList;

      const tokens = q.split(" ").filter(Boolean);
      return normalizedList.filter((item) => {
        const hay = normalizeMediaText(`${item.artist || ""} ${item.title || ""} ${item.file || ""}`);
        return hay.includes(q) || tokens.every((tok) => hay.includes(tok));
      });
    } catch (e) {
      if (t) clearTimeout(t);
      return [];
    }
  }

  function start() {
    if (started) return;
    started = true;
    bindFirebaseMirrors();
    if (manualMode === "lan") {
      checkLanHealth(true).then((ok) => {
        if (ok) connectSSE();
      });
    } else {
      emitStatusIfChanged();
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => { wanOnline = true; emitStatusIfChanged(); });
      window.addEventListener("offline", () => { wanOnline = false; emitStatusIfChanged(); });
    }
  }

  return {
    start,
    on,
    getStatus,
    checkLanHealth,
    setMode,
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
    try { window.history.pushState({ modo: normalized }, "", targetUrl); } catch (e) {}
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
```[cite: 11]

---

### 2. `js/tablet.js`

```javascript
let tabletPendingSong = null;
let inactivityTimer = null;
const INACTIVITY_MS = 20000;
const LOCAL_CATALOG_CACHE_KEY = "karaoke_local_catalog_cache_v1";
let localCatalogCache = (() => {
  try {
    const raw = localStorage.getItem(LOCAL_CATALOG_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
})();
let localCatalogFetchPromise = null;
let currentSyncStatus = KaraokeSync.getStatus();
let latestQueueData = {};
let latestCurrentSong = null;

function refreshLocalCatalogInBackground() {
  if (localCatalogFetchPromise) return localCatalogFetchPromise;
  localCatalogFetchPromise = KaraokeSync.fetchLocalCatalog()
    .then((items) => {
      if (Array.isArray(items) && items.length) {
        localCatalogCache = items;
        try {
          localStorage.setItem(LOCAL_CATALOG_CACHE_KEY, JSON.stringify(items));
        } catch (e) {}
      }
      return localCatalogCache;
    })
    .catch(() => localCatalogCache)
    .finally(() => {
      localCatalogFetchPromise = null;
    });
  return localCatalogFetchPromise;
}

const TABLET_BLOCKED_VIDEOS_KEY = "karaoke_blocked_videos_v1";
const TABLET_BLOCKED_CHANNELS_KEY = "karaoke_blocked_channels_v1";

let blockedVideosSet = new Set();
let blockedChannelsSet = new Set();
let blockedSyncBound = false;

function loadLocalBlockedSet(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : []);
  } catch (e) {
    return new Set();
  }
}

function saveLocalBlockedSet(storageKey, setObj) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(Array.from(setObj)));
  } catch (e) {}
}

function normalizeChannelName(channelTitle) {
  return String(channelTitle || "").trim().toLowerCase();
}

function encodeChannelKey(channelTitle) {
  const norm = normalizeChannelName(channelTitle);
  if (!norm) return "";
  return encodeURIComponent(norm).replace(/\./g, "%2E");
}

function encodeVideoKey(videoId) {
  return String(videoId || "").trim().replace(/[.#$\[\]]/g, "_");
}

blockedVideosSet = loadLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY);
blockedChannelsSet = loadLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY);

function bindBlockedListsSync() {
  if (blockedSyncBound || typeof db === "undefined") return;
  blockedSyncBound = true;

  try {
    db.ref("karaoke/blockedVideos").on("value", (snap) => {
      const val = snap.val() || {};
      const nextSet = new Set(loadLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY));
      Object.entries(val).forEach(([key, entry]) => {
        if (entry && typeof entry === "object" && entry.videoId) nextSet.add(String(entry.videoId).trim());
        else if (typeof entry === "string" && entry.trim()) nextSet.add(entry.trim());
        else if (key) nextSet.add(String(key).trim());
      });
      blockedVideosSet = nextSet;
      saveLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY, blockedVideosSet);
    });

    db.ref("karaoke/blockedChannels").on("value", (snap) => {
      const val = snap.val() || {};
      const nextSet = new Set(loadLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY));
      Object.entries(val).forEach(([key, entry]) => {
        if (entry && typeof entry === "object" && entry.channelTitle) {
          const norm = normalizeChannelName(entry.channelTitle);
          if (norm) nextSet.add(norm);
        } else if (typeof entry === "string" && entry.trim()) {
          nextSet.add(normalizeChannelName(entry));
        } else if (key) {
          try {
            nextSet.add(normalizeChannelName(decodeURIComponent(String(key).replace(/%2E/g, "."))));
          } catch (e) {
            nextSet.add(normalizeChannelName(String(key)));
          }
        }
      });
      blockedChannelsSet = nextSet;
      saveLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY, blockedChannelsSet);
    });
  } catch (e) {}
}

function blockVideoAndUploader(videoId, channelTitle) {
  const cleanVid = String(videoId || "").trim();
  const cleanChannel = normalizeChannelName(channelTitle);

  if (cleanVid) {
    blockedVideosSet.add(cleanVid);
    saveLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY, blockedVideosSet);
  }
  if (cleanChannel) {
    blockedChannelsSet.add(cleanChannel);
    saveLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY, blockedChannelsSet);
  }

  if (typeof db !== "undefined" && currentSyncStatus.wanOnline && currentSyncStatus.manualMode !== "lan") {
    try {
      if (cleanVid) {
        const vKey = encodeVideoKey(cleanVid);
        if (vKey) db.ref("karaoke/blockedVideos/" + vKey).set({ videoId: cleanVid, channelTitle: channelTitle || "", blockedAt: Date.now() }).catch(() => {});
      }
      if (cleanChannel) {
        const cKey = encodeChannelKey(cleanChannel);
        if (cKey) db.ref("karaoke/blockedChannels/" + cKey).set({ channelTitle: channelTitle || cleanChannel, normalizedChannel: cleanChannel, blockedAt: Date.now() }).catch(() => {});
      }
    } catch (e) {}
  }
}

function isSongBlocked(videoId, channelTitle) {
  const cleanVid = String(videoId || "").trim();
  const cleanChannel = normalizeChannelName(channelTitle);
  if (cleanVid && blockedVideosSet.has(cleanVid)) return true;
  if (cleanChannel && blockedChannelsSet.has(cleanChannel)) return true;
  return false;
}

window.karaokeBlockVideoAndUploader = blockVideoAndUploader;
window.karaokeIsSongBlocked = isSongBlocked;

function isFullscreenActive() {
  return !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

function updateFullscreenButton() {
  const btn = document.getElementById("btn-tablet-fullscreen");
  if (!btn) return;
  btn.classList.toggle("hidden", isFullscreenActive());
}

function enterFullscreen() {
  const el = document.documentElement || document.body;
  if (!isFullscreenActive()) {
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else if (el.msRequestFullscreen) el.msRequestFullscreen();
  }
}

function goToSearchView() {
  document.getElementById("tablet-idle")?.classList.add("hidden");
  document.getElementById("tablet-active")?.classList.remove("hidden");
  resetGuestSearch();
  resetInactivityTimer();
  updateFullscreenButton();
  refreshLocalCatalogInBackground();
}

function goToHomeView() {
  clearTimeout(inactivityTimer);
  document.getElementById("tablet-active")?.classList.add("hidden");
  document.getElementById("tablet-idle")?.classList.remove("hidden");
  resetGuestSearch();
  updateFullscreenButton();
}

function renderGuestQueue(data) {
  const items = Object.values(data || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
  const countEl = document.getElementById("guest-queue-count");
  if (countEl) countEl.innerText = items.length;
  const container = document.getElementById("guest-queue-list");
  if (!container) return;

  if (!items.length) {
    container.innerHTML = "<p class='guest-text-large' style='color:#666;'>Aún no hay canciones en la fila. ¡Sé el primero!</p>";
    return;
  }

  const isYtOffline = !currentSyncStatus.wanOnline;
  container.innerHTML = items.map((item, idx) => {
    const isLocal = item.source === "local" || String(item.videoId || "").startsWith("local_");
    const offlineBadge = (!isLocal && isYtOffline)
      ? `<span class="offline-pill" style="display:inline-block; margin-top:4px; padding:2px 8px; border-radius:999px; background:#f3e2e2; color:#8f2d2d; font-size:0.78rem; font-weight:600;">Sin conexión (se conserva en cola)</span>`
      : "";
    return `
      <div class="queue-item">
        <div class="result-info">
          <div class="result-title">${idx + 1}. ${item.title}</div>
          <div class="result-meta">Canta: <strong>${item.singer}</strong> ${isLocal ? "• Local PC" : "• YouTube"}</div>
          ${offlineBadge}
        </div>
      </div>`;
  }).join("");
}

function initGuest() {
  bindBlockedListsSync();
  refreshLocalCatalogInBackground();

  const btnGoSearch = document.getElementById("btn-tablet-go-search");
  const btnFullscreen = document.getElementById("btn-tablet-fullscreen");
  const btnBackHome = document.getElementById("btn-tablet-back-home");
  const activeScreen = document.getElementById("tablet-active");

  if (btnGoSearch && !btnGoSearch.dataset.bound) {
    btnGoSearch.dataset.bound = "true";
    btnGoSearch.addEventListener("click", goToSearchView);
  }
  if (btnFullscreen && !btnFullscreen.dataset.bound) {
    btnFullscreen.dataset.bound = "true";
    btnFullscreen.addEventListener("click", enterFullscreen);
  }
  if (btnBackHome && !btnBackHome.dataset.bound) {
    btnBackHome.dataset.bound = "true";
    btnBackHome.addEventListener("click", goToHomeView);
  }

  ["fullscreenchange", "webkitfullscreenchange", "mozfullscreenchange", "MSFullscreenChange"].forEach((evt) => {
    document.addEventListener(evt, updateFullscreenButton);
  });
  updateFullscreenButton();

  ["click", "touchstart", "keypress"].forEach((evt) => {
    if (activeScreen && !activeScreen.dataset.bound) {
      activeScreen.dataset.bound = "true";
      activeScreen.addEventListener(evt, resetInactivityTimer);
    }
  });

  const btnSearch = document.getElementById("btn-search");
  if (btnSearch && !btnSearch.dataset.bound) {
    btnSearch.dataset.bound = "true";
    btnSearch.addEventListener("click", searchYouTube);
  }
  const searchInput = document.getElementById("search-input");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") searchYouTube();
    });
  }

  KaraokeSync.on("karaoke/current", (snap) => {
    latestCurrentSong = snap.val() || null;
  });

  KaraokeSync.on("karaoke/queue", (snap) => {
    latestQueueData = snap.val() || {};
    renderGuestQueue(latestQueueData);
  });

  KaraokeSync.on("karaoke/syncStatus", (snap) => {
    currentSyncStatus = snap.val() || KaraokeSync.getStatus();
    renderGuestQueue(latestQueueData);
    const badge = document.getElementById("tablet-mode-badge");
    if (badge) {
      if (currentSyncStatus.soloLocalManual) badge.innerText = "Modo: Solo local (sin internet)";
      else if (!currentSyncStatus.wanOnline) badge.innerText = "Sin internet — Solo librería local";
      else badge.innerText = "Modo: Híbrido (Local + YouTube)";
    }
    refreshLocalCatalogInBackground();
  });
}

function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    goToHomeView();
  }, INACTIVITY_MS);
}

function switchGuestTab(tab) {
  document.getElementById("tab-search-btn")?.classList.toggle("active", tab === "search");
  document.getElementById("tab-queue-btn")?.classList.toggle("active", tab === "queue");
  document.getElementById("guest-tab-search")?.classList.toggle("hidden", tab !== "search");
  document.getElementById("guest-tab-queue")?.classList.toggle("hidden", tab !== "queue");
}

function renderSearchResults(resultsDiv, items) {
  if (!resultsDiv) return;
  resultsDiv.innerHTML = items.map((item, idx) => {
    const vid = item.videoId || item.id || `local_${idx}_${Date.now()}`;
    const rawTitle = String(item.title || item.file || "").replace(/'/g, "").replace(/"/g, "").trim();
    const artist = String(item.artist || "").replace(/'/g, "").replace(/"/g, "").trim();
    const source = item.source === "local" ? "local" : "youtube";
    const thumb = String(item.thumb || "icons/icon-192.png").replace(/^http:\/\//i, "https://");
    const channel = item.channelTitle || (source === "local" ? "Librería Local PC" : "");
    const localUrl = window.normalizeLocalMediaUrl
      ? window.normalizeLocalMediaUrl(item.localUrl || item.url || "", item.file || "")
      : String(item.localUrl || item.url || "").replace(/^http:\/\//i, "https://");
    const file = item.file || "";

    const localFullLabel = artist && rawTitle.toLowerCase() !== artist.toLowerCase()
      ? `${rawTitle} - ${artist}`
      : rawTitle;
    const displayTitle = source === "local" ? localFullLabel : rawTitle;
    const metaLabel = source === "local"
      ? `💻 Local PC${artist ? ` • ${artist}` : ""} • ${channel}`
      : `🌐 YouTube • ${channel}`;

    const payload = encodeURIComponent(JSON.stringify({
      videoId: vid,
      title: displayTitle,
      thumb,
      channelTitle: channel,
      source,
      localUrl,
      file
    }));

    return `
      <div class="result-item">
        <img src="${thumb}" alt="" onerror="this.onerror=null;this.src='icons/icon-192.png';">
        <div class="result-info">
          <div class="result-title">${displayTitle}</div>
          <div class="result-meta">${metaLabel}</div>
        </div>
        <button type="button" class="btn-primary btn-large-action" onclick="selectSongFromEncoded('${payload}')">Elegir</button>
      </div>`;
  }).join("");
}

window.selectSongFromEncoded = function (encoded) {
  try {
    const obj = JSON.parse(decodeURIComponent(encoded));
    selectSong(obj.videoId, obj.title, obj.thumb, obj.channelTitle, obj);
  } catch (e) {}
};

function filterLocalCatalog(catalog, qNorm, tokens) {
  return (catalog || [])
    .filter((it) => {
      const hay = (window.normalizeMediaText || ((s) => String(s || "").toLowerCase()))(
        `${it.artist || ""} ${it.title || ""} ${it.file || ""}`
      );
      return hay.includes(qNorm) || tokens.every((tok) => hay.includes(tok));
    })
    .map((it) => ({
      ...it,
      source: "local",
      localUrl: window.normalizeLocalMediaUrl
        ? window.normalizeLocalMediaUrl(it.url || it.localUrl || "", it.file || "")
        : (it.url || it.localUrl || "")
    }));
}

async function searchYouTube() {
  bindBlockedListsSync();

  const inputEl = document.getElementById("search-input");
  const q = (inputEl?.value || "").trim();
  if (!q) return;
  const resultsDiv = document.getElementById("search-results");
  document.getElementById("search-hint")?.classList.add("hidden");
  resultsDiv?.classList.remove("hidden");

  const status = KaraokeSync.getStatus();
  const normFn = window.normalizeMediaText || ((s) => String(s || "").toLowerCase().trim());
  const qNorm = normFn(q);
  const tokens = qNorm.split(" ").filter(Boolean);

  let catalogSource = localCatalogCache;
  if (!catalogSource.length) {
    if (resultsDiv) resultsDiv.innerHTML = "<p class='guest-text-large' style='padding:12px 0;'>Buscando en librería local...</p>";
    catalogSource = await refreshLocalCatalogInBackground();
  } else {
    refreshLocalCatalogInBackground();
  }

  const localMatches = filterLocalCatalog(catalogSource, qNorm, tokens);

  if (status.soloLocalManual) {
    if (localMatches.length > 0) {
      renderSearchResults(resultsDiv, localMatches.slice(0, 12));
    } else if (resultsDiv) {
      resultsDiv.innerHTML = catalogSource.length
        ? `<p class='guest-text-large'>No hay coincidencias para "${q}" entre las ${catalogSource.length} canciones locales.</p>`
        : "<p class='guest-text-large'>No se pudo leer el catálogo local (0 canciones cargadas). Verifica que el PC siga activo en LAN.</p>";
    }
    return;
  }

  if (!status.wanOnline) {
    if (localMatches.length > 0) {
      renderSearchResults(resultsDiv, localMatches.slice(0, 12));
    } else if (resultsDiv) {
      resultsDiv.innerHTML = "<p class='guest-text-large'>Sin conexión a internet y sin coincidencias en la librería local.</p>";
    }
    return;
  }

  if (localMatches.length > 0) {
    renderSearchResults(resultsDiv, localMatches.slice(0, 12));
  } else if (resultsDiv) {
    resultsDiv.innerHTML = "<p class='guest-text-large' style='padding:12px 0;'>Buscando versiones de karaoke...</p>";
  }

  try {
    const query = encodeURIComponent(q + " karaoke");
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=15&q=${query}&key=${YOUTUBE_API_KEY}`;
    const res = await fetch(url);
    const json = await res.json();

    const filteredItems = (json.items || []).filter((item) => {
      const vid = item?.id?.videoId;
      const channel = item?.snippet?.channelTitle || "";
      return vid && !isSongBlocked(vid, channel);
    });

    const ytMatches = filteredItems.slice(0, 8).map((item) => ({
      videoId: item.id.videoId,
      title: (item.snippet.title || "").replace(/'/g, "").replace(/"/g, ""),
      thumb: (item.snippet.thumbnails.high || item.snippet.thumbnails.medium || item.snippet.thumbnails.default).url,
      channelTitle: item.snippet.channelTitle || "",
      source: "youtube"
    }));

    const localKeys = new Set(localMatches.map((m) => normFn(m.title || m.file || "")));
    const dedupedYt = ytMatches.filter((y) => !localKeys.has(normFn(y.title)));
    const combined = [...localMatches.slice(0, 8), ...dedupedYt];

    if (!combined.length) {
      if (resultsDiv) resultsDiv.innerHTML = "<p class='guest-text-large'>No se encontraron resultados. Intenta con otro término.</p>";
      return;
    }
    renderSearchResults(resultsDiv, combined.slice(0, 12));
  } catch (err) {
    if (localMatches.length > 0) {
      renderSearchResults(resultsDiv, localMatches.slice(0, 12));
    } else if (resultsDiv) {
      resultsDiv.innerHTML = "<p class='guest-text-large' style='color:#a85555;'>Error buscando en YouTube. Revisa tu conexión o API Key.</p>";
    }
  }
}

function selectSong(videoId, title, thumb, channelTitle = "", extra = {}) {
  if (extra.source !== "local" && isSongBlocked(videoId, channelTitle)) {
    alert("Este video o canal está bloqueado porque no permite reproducción en pantalla.");
    return;
  }
  tabletPendingSong = {
    videoId,
    title,
    thumb,
    channelTitle,
    source: extra.source || "youtube",
    localUrl: window.normalizeLocalMediaUrl
      ? window.normalizeLocalMediaUrl(extra.localUrl || "", extra.file || "")
      : String(extra.localUrl || "").replace(/^http:\/\//i, "https://"),
    file: extra.file || ""
  };
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  const thumbEl = document.getElementById("confirm-thumb");
  if (thumbEl) thumbEl.src = thumb || "icons/icon-192.png";
  const titleEl = document.getElementById("confirm-title");
  if (titleEl) titleEl.innerText = title;
  document.getElementById("confirm-card")?.classList.remove("hidden");
}

function cancelSelection() {
  tabletPendingSong = null;
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
  document.getElementById("search-results")?.classList.remove("hidden");
}

function confirmSong() {
  if (!tabletPendingSong) return;
  const singer = (document.getElementById("guest-name")?.value || "").trim() || "Invitado";
  const now = Date.now();
  const songToAssign = { ...tabletPendingSong, singer, order: now, createdAt: now };

  const hadCurrent = Boolean(latestCurrentSong);
  if (!hadCurrent && Object.keys(latestQueueData || {}).length === 0) {
    KaraokeSync.setCurrent(songToAssign);
    latestCurrentSong = songToAssign;
  } else {
    KaraokeSync.pushQueueItem(songToAssign);
  }

  const count = Object.keys(latestQueueData || {}).length;
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-summary").innerHTML = !hadCurrent && count === 0
    ? `<strong>${songToAssign.title}</strong> quedó lista en TV para <strong>${singer}</strong>.<br>Esperando Play para iniciar.`
    : `<strong>${songToAssign.title}</strong> quedó asignada para <strong>${singer}</strong>.<br>Hay <strong>${count}</strong> canción(es) en la cola.`;
  document.getElementById("added-card")?.classList.remove("hidden");
  tabletPendingSong = null;
}

function resetGuestSearch() {
  tabletPendingSong = null;
  const si = document.getElementById("search-input");
  const gn = document.getElementById("guest-name");
  if (si) { si.value = ""; si.disabled = false; }
  if (gn) gn.value = "";
  const sr = document.getElementById("search-results");
  if (sr) { sr.innerHTML = ""; sr.classList.remove("hidden"); }
  document.getElementById("search-hint")?.classList.remove("hidden");
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
  switchGuestTab("search");
}

function tabletStartCurrentSong() {
  if (latestCurrentSong) {
    KaraokeSync.sendCommand("play", null);
    return;
  }
  const entries = Object.entries(latestQueueData || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  if (!entries.length) return;
  const [firstKey, nextSong] = entries[0];
  KaraokeSync.setCurrent(nextSong);
  KaraokeSync.removeQueueItem(firstKey);
  KaraokeSync.sendCommand("play", null);
}
```[cite: 12]

---

### 3. `js/admin.js`

```javascript
let isMuted = false;
let isSeeking = false;
let waitAudioRemoteOn = true;
let applauseAudioRemoteOn = true;
let soloLocalOn = false;
let adminLatestCurrent = null;
let adminLatestQueue = {};
let adminLatestHistory = {};

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function renderSyncStatusBadge(status) {
  const el = document.getElementById("admin-sync-status");
  if (!el || !status) return;
  const modeLabel = status.manualMode === "lan" ? "Solo local (sin internet)" : "Híbrido (Local + YouTube)";
  const conn = status.manualMode === "lan"
    ? (status.lanReachable ? "PC OK" : "PC sin respuesta")
    : (status.wanOnline ? "Online OK" : "Sin internet");
  el.innerText = `${modeLabel} • ${conn}`;
}

function initAdminAudioControls() {
  KaraokeSync.on("karaoke/settings/waitAudio", (snap) => {
    waitAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-wait-audio");
    if (btn) btn.innerText = waitAudioRemoteOn ? "🎵 Espera (TV): ON" : "🎵 Espera (TV): OFF";
  });

  KaraokeSync.on("karaoke/settings/applauseAudio", (snap) => {
    applauseAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-applause-audio");
    if (btn) btn.innerText = applauseAudioRemoteOn ? "👏 Aplausos (TV): ON" : "👏 Aplausos (TV): OFF";
  });

  KaraokeSync.on("karaoke/settings/audioVolume", (snap) => {
    const val = snap.val() !== null ? snap.val() : 60;
    const slider = document.getElementById("admin-audio-volume");
    const label = document.getElementById("admin-audio-volume-val");
    if (slider) slider.value = val;
    if (label) label.innerText = val + "%";
  });

  KaraokeSync.on("karaoke/settings/soloLocal", (snap) => {
    soloLocalOn = snap.val() === true;
    const toggle = document.getElementById("admin-solo-local-toggle");
    if (toggle && toggle.checked !== soloLocalOn) toggle.checked = soloLocalOn;
  });

  KaraokeSync.on("karaoke/syncStatus", (snap) => {
    renderSyncStatusBadge(snap.val());
  });
}

function applyManualMode(mode) {
  const normalized = mode === "lan" ? "lan" : "cloud";
  soloLocalOn = normalized === "lan";
  const toggle = document.getElementById("admin-solo-local-toggle");
  if (toggle) toggle.checked = soloLocalOn;
  KaraokeSync.setMode(normalized, { preservePlayback: true });
  if (typeof db !== "undefined" && typeof HAS_FIREBASE !== "undefined" && HAS_FIREBASE) {
    db.ref("karaoke/settings/manualMode").set(normalized).catch(() => {});
  }
}

function toggleSoloLocal() {
  applyManualMode(!soloLocalOn ? "lan" : "cloud");
}

function toggleWaitAudio() {
  KaraokeSync.setSetting("waitAudio", !waitAudioRemoteOn);
}

function toggleApplauseAudio() {
  KaraokeSync.setSetting("applauseAudio", !applauseAudioRemoteOn);
}

function triggerApplauseAudio() {
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/audioCommand").set({ action: "applause", ts: Date.now() }).catch(() => {});
  }
}

function setAudioVolume(val) {
  const num = Math.max(0, Math.min(100, Number(val) || 0));
  const label = document.getElementById("admin-audio-volume-val");
  if (label) label.innerText = num + "%";
  KaraokeSync.setSetting("audioVolume", num);
}

function initAdmin() {
  initAdminAudioControls();

  const soloToggle = document.getElementById("admin-solo-local-toggle");
  if (soloToggle && !soloToggle.dataset.bound) {
    soloToggle.dataset.bound = "true";
    soloToggle.addEventListener("change", (e) => applyManualMode(e.target.checked ? "lan" : "cloud"));
  }

  const autoToggle = document.getElementById("admin-autostart-toggle");
  if (autoToggle && !autoToggle.dataset.bound) {
    autoToggle.dataset.bound = "true";
    KaraokeSync.on("karaoke/settings/autoStart", (snap) => {
      const val = snap.val() === true;
      if (autoToggle.checked !== val) autoToggle.checked = val;
    });
    autoToggle.addEventListener("change", (e) => KaraokeSync.setSetting("autoStart", e.target.checked));
  }

  KaraokeSync.on("karaoke/current", (snap) => {
    const cur = snap.val();
    adminLatestCurrent = cur || null;
    const nowEl = document.getElementById("admin-now-playing");
    if (nowEl) nowEl.innerText = cur ? `${cur.title} — ${cur.singer}` : "Ninguna canción activa";
  });

  KaraokeSync.on("karaoke/progress", (snap) => {
    const p = snap.val();
    const slider = document.getElementById("admin-progress-slider");
    const curEl = document.getElementById("admin-progress-current");
    const durEl = document.getElementById("admin-progress-duration");
    if (!slider || !curEl || !durEl) return;
    if (!p || !p.duration) {
      if (!isSeeking) { slider.value = 0; slider.max = 100; }
      curEl.innerText = "0:00"; durEl.innerText = "0:00";
      return;
    }
    if (!isSeeking) { slider.max = p.duration; slider.value = p.currentTime || 0; }
    curEl.innerText = formatTime(p.currentTime);
    durEl.innerText = formatTime(p.duration);
  });

  KaraokeSync.on("karaoke/queue", (snap) => {
    adminLatestQueue = snap.val() || {};
    const entries = Object.entries(adminLatestQueue).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const qDiv = document.getElementById("admin-queue");
    const sDiv = document.getElementById("admin-singers");
    if (!qDiv) return;
    if (!entries.length) {
      qDiv.innerHTML = "<p style='color:#777;'>La cola está vacía.</p>";
      if (sDiv) sDiv.innerHTML = "<p style='color:#777;'>Nadie en espera.</p>";
      return;
    }
    const st = KaraokeSync.getStatus();
    qDiv.innerHTML = entries.map(([id, item], idx) => {
      const isLocal = item.source === "local" || String(item.videoId || "").startsWith("local_");
      const offlineTag = (!isLocal && !st.wanOnline && st.manualMode !== "lan") ? " • <span style='color:#a84444;'>Sin conexión</span>" : "";
      return `
        <div class="queue-item">
          <div class="result-info">
            <div class="result-title">${idx + 1}. ${item.title}</div>
            <div class="result-meta">${item.singer} (${isLocal ? "Local" : "YouTube"})${offlineTag}</div>
          </div>
          <div class="queue-actions">
            ${idx > 0 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', -1)">↑</button>` : ""}
            ${idx < entries.length - 1 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', 1)">↓</button>` : ""}
            <button type="button" class="btn-danger" onclick="removeFromQueue('${id}')">✕</button>
          </div>
        </div>`;
    }).join("");
    if (sDiv) {
      sDiv.innerHTML = [...new Set(entries.map(([, item]) => item.singer))].map((s) => `<span class="singer-pill">🎤 ${s}</span>`).join("");
    }
  });

  KaraokeSync.on("karaoke/history", (snap) => {
    adminLatestHistory = snap.val() || {};
    const hDiv = document.getElementById("admin-history");
    if (!hDiv) return;
    const entries = Object.entries(adminLatestHistory).reverse();
    if (!entries.length) {
      hDiv.innerHTML = "<p style='color:#777; font-size:0.9rem;'>Aún no hay canciones en el historial.</p>";
      return;
    }
    hDiv.innerHTML = entries.map(([id, item]) => `
      <div class="queue-item">
        <div class="result-info">
          <div class="result-title">${item.title || "Canción"}</div>
          <div class="result-meta">${item.singer || "Invitado"}</div>
        </div>
        <div class="queue-actions">
          <button type="button" class="btn-primary" onclick="recallFromHistory('${id}')">↩ Volver a la cola</button>
        </div>
      </div>`).join("");
  });
}

function recallFromHistory(id) {
  const song = adminLatestHistory[id];
  if (!song) return;
  const now = Date.now();
  KaraokeSync.pushQueueItem({ ...song, order: now, createdAt: now });
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/history/" + id).remove().catch(() => {});
  }
}

function clearHistory() {
  if (!confirm("¿Seguro que quieres borrar todo el historial de canciones?")) return;
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/history").remove().catch(() => {});
  }
}

function seekVideo(val) {
  isSeeking = true;
  sendCommand("seek", Number(val) || 0);
  setTimeout(() => { isSeeking = false; }, 400);
}
function sendCommand(action, value = null) { KaraokeSync.sendCommand(action, value); }
function stopAndGoToNextTurn() { sendCommand("stopNext", null); }
function setVolume(val) { document.getElementById("admin-volume-val").innerText = val + "%"; sendCommand("volume", Number(val)); }
function toggleMute() { isMuted = !isMuted; document.getElementById("btn-mute").innerText = isMuted ? "🔇" : "🔊"; sendCommand("mute", isMuted); }
function cancelCurrentAndIdle() { KaraokeSync.setCurrent(null); KaraokeSync.setProgress(null); sendCommand("idle"); }
function removeFromQueue(id) { KaraokeSync.removeQueueItem(id); }

function moveQueueItem(id, direction) {
  const entries = Object.entries(adminLatestQueue || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const idx = entries.findIndex(([k]) => k === id);
  const swapIdx = idx + direction;
  if (idx < 0 || swapIdx < 0 || swapIdx >= entries.length) return;
  const [idA, a] = entries[idx];
  const [idB, b] = entries[swapIdx];
  const nextQueue = { ...(adminLatestQueue || {}) };
  nextQueue[idA] = { ...a, order: b.order || swapIdx };
  nextQueue[idB] = { ...b, order: a.order || idx };
  KaraokeSync.setQueue(nextQueue);
}

function playNext() {
  if (adminLatestCurrent) KaraokeSync.pushHistoryItem(adminLatestCurrent);
  const entries = Object.entries(adminLatestQueue || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  if (!entries.length) {
    KaraokeSync.setCurrent(null);
    sendCommand("idle");
    return;
  }
  const [firstKey, nextSong] = entries[0];
  KaraokeSync.setCurrent(nextSong);
  KaraokeSync.removeQueueItem(firstKey);
}

function playPrevious() {
  const entries = Object.entries(adminLatestHistory || {});
  if (!entries.length) return;
  const [lastKey, prevSong] = entries[entries.length - 1];
  KaraokeSync.setCurrent(prevSong);
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/history/" + lastKey).remove().catch(() => {});
  }
}

function adminAddByUrl() {
  const singer = document.getElementById("admin-add-singer").value.trim() || "Invitado";
  const title = document.getElementById("admin-add-title").value.trim() || "Canción seleccionada";
  const url = document.getElementById("admin-add-url").value.trim();
  const match = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
  if (!match) return alert("Enlace de YouTube no válido.");
  const now = Date.now();
  KaraokeSync.pushQueueItem({
    videoId: match[1],
    title,
    thumb: `https://img.youtube.com/vi/${match[1]}/mqdefault.jpg`,
    singer,
    source: "youtube",
    order: now,
    createdAt: now
  });
  document.getElementById("admin-add-singer").value = "";
  document.getElementById("admin-add-title").value = "";
  document.getElementById("admin-add-url").value = "";
}
```[cite: 10]

---

### 4. `js/tv.js`

```javascript
let tvPlayer;
let tvUnlocked = false;
let isTransitioning = false;
let waitingForManualPlay = false;
let autoStartEnabled = false;
let pendingSong = null;
let currentSongMeta = null;
let progressInterval = null;
let activeSourceType = "youtube"; // "youtube" | "local"
let activeMediaKey = "";
let latestQueueMap = {};

// Audios exclusivos de TV (PC)
let tvWaitAudio = null;
let tvApplauseAudio = null;
let waitAudioEnabled = true;
let applauseAudioEnabled = true;
let tvAudioVolume = 0.6;
let lastApplauseCmdTs = 0;

function getLocalVideoEl() {
  return document.getElementById("tv-local-video");
}

function isLocalSong(song) {
  return Boolean(song && (song.source === "local" || song.localUrl || song.file || String(song.videoId || "").startsWith("local_")));
}

function resolveSafeLocalUrl(song) {
  if (typeof window.normalizeLocalMediaUrl === "function") {
    return window.normalizeLocalMediaUrl((song && (song.localUrl || song.url)) || "", (song && song.file) || "");
  }
  const baseUrl = (typeof window.getLanServerUrl === "function" ? window.getLanServerUrl() : LAN_SERVER_URL).replace(/\/+$/, "");
  let url = String((song && (song.localUrl || song.url)) || "").trim();
  if (!url && song && song.file) {
    url = `${baseUrl}/videos/${encodeURIComponent(song.file)}`;
  }
  if (/^http:\/\//i.test(url)) {
    url = url.replace(/^http:\/\//i, "https://");
  }
  return url;
}

function ensureTvAudios() {
  if (!tvWaitAudio) {
    tvWaitAudio = new Audio("audio/espera.mp3");
    tvWaitAudio.loop = true;
    tvWaitAudio.volume = tvAudioVolume;
  }
  if (!tvApplauseAudio) {
    tvApplauseAudio = new Audio("audio/aplausos.mp3");
    tvApplauseAudio.volume = Math.min(1, tvAudioVolume + 0.25);
  }
}

function syncTvWaitMusic(shouldPlay) {
  if (!tvUnlocked) return;
  ensureTvAudios();
  if (shouldPlay && waitAudioEnabled) {
    tvWaitAudio.play().catch(() => {});
  } else {
    try { tvWaitAudio.pause(); } catch (e) {}
  }
}

function playTvApplause() {
  if (!tvUnlocked || !applauseAudioEnabled) return;
  ensureTvAudios();
  try {
    tvApplauseAudio.currentTime = 0;
    tvApplauseAudio.play().catch(() => {});
  } catch (e) {}
}

function stopLocalVideoImmediately() {
  const vid = getLocalVideoEl();
  if (!vid) return;
  try { vid.pause(); } catch (e) {}
  vid.removeAttribute("src");
  try { vid.load(); } catch (e) {}
  vid.classList.add("hidden");
}

function stopTvVideoImmediately() {
  activeMediaKey = "";
  try { tvPlayer?.pauseVideo?.(); } catch (e) {}
  try { tvPlayer?.stopVideo?.(); } catch (e) {}
  stopLocalVideoImmediately();
}

const BLOCKED_VIDEOS_KEY = "karaoke_blocked_videos_v1";
const BLOCKED_CHANNELS_KEY = "karaoke_blocked_channels_v1";
const BLOCKED_TTL_MS = 1000 * 60 * 60 * 24 * 7;

function loadBlockedMap(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const cleaned = {};
    Object.entries(parsed).forEach(([k, exp]) => {
      if (typeof exp === "number" && exp > now) cleaned[k] = exp;
    });
    return cleaned;
  } catch (e) {
    return {};
  }
}

function saveBlockedMap(key, mapObj) {
  try { localStorage.setItem(key, JSON.stringify(mapObj)); } catch (e) {}
}

let blockedVideosMap = loadBlockedMap(BLOCKED_VIDEOS_KEY);
let blockedChannelsMap = loadBlockedMap(BLOCKED_CHANNELS_KEY);

window.karaokeIsSongBlocked = function (videoId, channelTitle) {
  const now = Date.now();
  const vid = (videoId || "").trim();
  const ch = (channelTitle || "").trim().toLowerCase();
  if (vid && blockedVideosMap[vid] && blockedVideosMap[vid] > now) return true;
  if (ch && blockedChannelsMap[ch] && blockedChannelsMap[ch] > now) return true;
  return false;
};

window.karaokeBlockVideoAndUploader = function (videoId, channelTitle) {
  const exp = Date.now() + BLOCKED_TTL_MS;
  const vid = (videoId || "").trim();
  const ch = (channelTitle || "").trim().toLowerCase();
  if (vid) blockedVideosMap[vid] = exp;
  if (ch) blockedChannelsMap[ch] = exp;
  saveBlockedMap(BLOCKED_VIDEOS_KEY, blockedVideosMap);
  saveBlockedMap(BLOCKED_CHANNELS_KEY, blockedChannelsMap);
};

function initTvParticles() {
  const container = document.getElementById("tv-particles");
  if (!container || container.childElementCount > 0) return;
  const symbols = ["♪", "♫", "✦", "•", "✧"];
  for (let i = 0; i < 24; i++) {
    const p = document.createElement("span");
    p.className = "tv-particle";
    p.textContent = symbols[Math.floor(Math.random() * symbols.length)];
    p.style.left = `${Math.random() * 100}%`;
    p.style.fontSize = `${14 + Math.random() * 20}px`;
    p.style.animationDuration = `${9 + Math.random() * 10}s`;
    p.style.animationDelay = `${Math.random() * 8}s`;
    container.appendChild(p);
  }
}

function ensureTvPlayer(onReadyCallback) {
  if (tvPlayer && typeof tvPlayer.loadVideoById === "function") {
    if (typeof onReadyCallback === "function") onReadyCallback();
    return;
  }
  if (typeof YT === "undefined" || typeof YT.Player !== "function") {
    setTimeout(() => ensureTvPlayer(onReadyCallback), 400);
    return;
  }
  tvPlayer = new YT.Player("tv-player", {
    height: "100%",
    width: "100%",
    playerVars: { autoplay: 1, controls: 1, rel: 0, playsinline: 1, origin: window.location.origin },
    events: {
      onReady: () => {
        if (typeof onReadyCallback === "function") onReadyCallback();
      },
      onStateChange: (ev) => {
        if (activeSourceType !== "youtube") return;
        if (ev.data === 1) syncTvWaitMusic(false);
        if (ev.data === 0) handleSongEnded();
      },
      onError: () => {
        if (activeSourceType !== "youtube") return;
        if (currentSongMeta) {
          window.karaokeBlockVideoAndUploader(currentSongMeta.videoId, currentSongMeta.channelTitle);
        }
        handleSongEnded();
      }
    }
  });
}

function showTvScreen(screen) {
  const viewTv = document.getElementById("view-tv");
  document.getElementById("tv-idle")?.classList.add("hidden");
  document.getElementById("tv-congrats")?.classList.add("hidden");
  document.getElementById("tv-next-up")?.classList.add("hidden");
  document.getElementById("tv-watermark")?.classList.add("hidden");

  if (screen === "player") {
    viewTv?.classList.add("tv-playing", "tv-fullscreen-video");
    document.body.classList.add("video-playing");
    document.getElementById("tv-watermark")?.classList.remove("hidden");
    syncTvWaitMusic(false);
  } else {
    viewTv?.classList.remove("tv-playing", "tv-fullscreen-video");
    document.body.classList.remove("video-playing");

    if (screen === "idle") {
      document.getElementById("tv-idle")?.classList.remove("hidden");
      syncTvWaitMusic(true);
    } else if (screen === "next") {
      document.getElementById("tv-next-up")?.classList.remove("hidden");
      syncTvWaitMusic(true);
    } else {
      syncTvWaitMusic(false);
    }

    if (screen === "congrats") {
      document.getElementById("tv-congrats")?.classList.remove("hidden");
      playTvApplause();
    }
  }
}

function startCurrentVideo(song) {
  if (!song) return;
  currentSongMeta = song;
  pendingSong = song;
  waitingForManualPlay = false;

  if (isLocalSong(song)) {
    showTvScreen("player");
    activeSourceType = "local";
    try { tvPlayer?.stopVideo?.(); } catch (e) {}
    document.getElementById("tv-player")?.classList.add("hidden");
    const vid = getLocalVideoEl();
    if (vid) {
      const url = resolveSafeLocalUrl(song);
      const mediaKey = `local:${url}`;
      vid.classList.remove("hidden");
      if (activeMediaKey !== mediaKey || vid.src !== url) {
        activeMediaKey = mediaKey;
        vid.src = url;
        vid.load();
      }
      vid.onplay = () => syncTvWaitMusic(false);
      vid.onended = () => handleSongEnded();
      vid.onerror = (err) => {
        console.warn("Error reproduciendo video local:", url, err);
        if (vid.currentTime > 0.5) handleSongEnded();
      };
      vid.play().catch((err) => {
        console.warn("Play automático bloqueado o fallido:", err);
      });
    }
    return;
  }

  const st = KaraokeSync.getStatus ? KaraokeSync.getStatus() : {};
  if (st.wanOnline === false) {
    waitingForManualPlay = true;
    const nowEl = document.getElementById("tv-now-playing");
    if (nowEl) {
      nowEl.innerHTML = `<strong>${song.singer || "Invitado"}</strong><br>${song.title} <span style="opacity:0.75;">(Sin conexión: tema de YouTube en espera)</span>`;
    }
    showTvScreen("next");
    return;
  }

  showTvScreen("player");
  activeSourceType = "youtube";
  stopLocalVideoImmediately();
  document.getElementById("tv-player")?.classList.remove("hidden");
  if (!song.videoId) return;
  const mediaKey = `yt:${song.videoId}`;
  ensureTvPlayer(() => {
    if (activeMediaKey !== mediaKey) {
      activeMediaKey = mediaKey;
      tvPlayer.loadVideoById(song.videoId);
    } else if (typeof tvPlayer.playVideo === "function") {
      tvPlayer.playVideo();
    }
  });
}

function showNextUpAndWait(song) {
  if (!song) return;
  currentSongMeta = song;
  pendingSong = song;
  waitingForManualPlay = true;
  const singerEl = document.getElementById("tv-next-singer");
  const titleEl = document.getElementById("tv-next-song-title");
  if (singerEl) singerEl.innerText = song.singer || "Siguiente cantante";
  if (titleEl) titleEl.innerText = song.title || "";
  stopTvVideoImmediately();
  showTvScreen("next");
}

function tvPrepareNext(autoPlayIfReady = false) {
  const data = latestQueueMap || {};
  const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  if (!entries.length) {
    KaraokeSync.setCurrent(null);
    stopTvVideoImmediately();
    showTvScreen("idle");
    return;
  }
  const [firstKey, nextSong] = entries[0];
  KaraokeSync.setCurrent(nextSong);
  KaraokeSync.removeQueueItem(firstKey);
  if (autoPlayIfReady || autoStartEnabled) {
    startCurrentVideo(nextSong);
  } else {
    showNextUpAndWait(nextSong);
  }
}

function startTvProgressLoop() {
  clearInterval(progressInterval);
  progressInterval = setInterval(() => {
    if (!currentSongMeta) return;
    if (activeSourceType === "local") {
      const vid = getLocalVideoEl();
      if (!vid || !vid.duration || isNaN(vid.duration)) return;
      KaraokeSync.setProgress({
        videoId: currentSongMeta.videoId || "",
        title: currentSongMeta.title || "",
        singer: currentSongMeta.singer || "",
        currentTime: Math.floor(vid.currentTime || 0),
        duration: Math.floor(vid.duration || 0),
        playerState: vid.paused ? 2 : 1,
        ts: Date.now()
      });
      return;
    }
    if (!tvPlayer || typeof tvPlayer.getCurrentTime !== "function") return;
    const duration = Math.floor(tvPlayer.getDuration() || 0);
    const currentTime = Math.floor(tvPlayer.getCurrentTime() || 0);
    const state = typeof tvPlayer.getPlayerState === "function" ? tvPlayer.getPlayerState() : -1;
    if (duration > 0) {
      KaraokeSync.setProgress({
        videoId: currentSongMeta.videoId || "",
        title: currentSongMeta.title || "",
        singer: currentSongMeta.singer || "",
        currentTime,
        duration,
        playerState: state,
        ts: Date.now()
      });
    }
  }, 1500);
}

function initTV() {
  initTvParticles();
  ensureTvAudios();
  startTvProgressLoop();
  ensureTvPlayer();

  const btnStart = document.getElementById("btn-start-audio");
  if (btnStart && !btnStart.dataset.bound) {
    btnStart.dataset.bound = "true";
    btnStart.addEventListener("click", () => {
      tvUnlocked = true;
      btnStart.classList.add("hidden");
      ensureTvAudios();
      ensureTvPlayer();
      if (currentSongMeta) {
        if (autoStartEnabled) startCurrentVideo(currentSongMeta);
        else showNextUpAndWait(currentSongMeta);
      } else {
        tvPrepareNext(false);
      }
    });
  }

  KaraokeSync.on("karaoke/settings/waitAudio", (snap) => {
    waitAudioEnabled = snap.val() !== false;
    const isIdle = !document.getElementById("tv-idle")?.classList.contains("hidden");
    const isNext = !document.getElementById("tv-next-up")?.classList.contains("hidden");
    syncTvWaitMusic(isIdle || isNext);
  });

  KaraokeSync.on("karaoke/settings/applauseAudio", (snap) => {
    applauseAudioEnabled = snap.val() !== false;
  });

  KaraokeSync.on("karaoke/settings/audioVolume", (snap) => {
    const val = snap.val();
    tvAudioVolume = val !== null ? Math.max(0, Math.min(1, Number(val) / 100)) : 0.6;
    ensureTvAudios();
    tvWaitAudio.volume = tvAudioVolume;
    tvApplauseAudio.volume = Math.min(1, tvAudioVolume + 0.25);
  });

  KaraokeSync.on("karaoke/audioCommand", (snap) => {
    const cmd = snap.val();
    if (!cmd || !tvUnlocked) return;
    if (cmd.ts && cmd.ts <= lastApplauseCmdTs) return;
    if (cmd.action === "applause") {
      lastApplauseCmdTs = cmd.ts || Date.now();
      playTvApplause();
    }
  });

  KaraokeSync.on("karaoke/settings/autoStart", (s) => { autoStartEnabled = s.val() === true; });

  KaraokeSync.on("karaoke/queue", (snap) => {
    latestQueueMap = snap.val() || {};
    const entries = Object.entries(latestQueueMap).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const items = entries.map(([, item]) => item);
    const qDiv = document.getElementById("tv-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((it, i) => `<div class="tv-queue-item"><strong>${i + 1}. ${it.singer}</strong><br>${it.title}</div>`).join("")
        : "<p style='opacity:0.65;'>La fila está vacía</p>";
    }

    if (tvUnlocked && !isTransitioning && !waitingForManualPlay && !currentSongMeta && entries.length > 0) {
      tvPrepareNext(false);
    }
  });

  KaraokeSync.on("karaoke/current", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tv-now-playing");
    if (!cur) {
      currentSongMeta = null;
      pendingSong = null;
      waitingForManualPlay = false;
      if (nowEl) nowEl.innerText = "Esperando canción...";
      KaraokeSync.setProgress(null);
      stopTvVideoImmediately();
      if (!isTransitioning) showTvScreen("idle");
      return;
    }
    currentSongMeta = cur;
    pendingSong = cur;
    if (nowEl) nowEl.innerHTML = `<strong>${cur.singer}</strong><br>${cur.title}`;
    if (tvUnlocked && !isTransitioning) {
      if (autoStartEnabled) startCurrentVideo(cur);
      else showNextUpAndWait(cur);
    }
  });

  KaraokeSync.on("karaoke/command", (snap) => {
    const cmd = snap.val();
    if (!cmd || !tvUnlocked) return;
    const localVid = getLocalVideoEl();

    if (cmd.action === "play") {
      syncTvWaitMusic(false);
      if (waitingForManualPlay && pendingSong) {
        startCurrentVideo(pendingSong);
      } else if (activeSourceType === "local" && localVid && localVid.src) {
        showTvScreen("player");
        localVid.play().catch(() => {});
      } else if (pendingSong) {
        if (isLocalSong(pendingSong)) {
          startCurrentVideo(pendingSong);
          return;
        }
        showTvScreen("player");
        ensureTvPlayer(() => {
          if (typeof tvPlayer.playVideo === "function") tvPlayer.playVideo();
          else tvPlayer.loadVideoById(pendingSong.videoId);
        });
      } else {
        tvPrepareNext(true);
      }
    }
    if (cmd.action === "pause") {
      if (activeSourceType === "local") localVid?.pause?.();
      else tvPlayer?.pauseVideo?.();
    }
    if (cmd.action === "seek" && typeof cmd.value === "number") {
      if (activeSourceType === "local" && localVid) localVid.currentTime = cmd.value;
      else tvPlayer?.seekTo?.(cmd.value, true);
    }
    if (cmd.action === "rewind") {
      if (activeSourceType === "local" && localVid) localVid.currentTime = Math.max(0, (localVid.currentTime || 0) - 10);
      else tvPlayer?.seekTo?.(Math.max(0, (tvPlayer.getCurrentTime?.() || 0) - 10), true);
    }
    if (cmd.action === "forward") {
      if (activeSourceType === "local" && localVid) localVid.currentTime = (localVid.currentTime || 0) + 10;
      else tvPlayer?.seekTo?.((tvPlayer.getCurrentTime?.() || 0) + 10, true);
    }
    if (cmd.action === "volume") {
      if (activeSourceType === "local" && localVid) localVid.volume = Math.max(0, Math.min(1, Number(cmd.value) / 100));
      else tvPlayer?.setVolume?.(cmd.value);
    }
    if (cmd.action === "mute") {
      if (activeSourceType === "local" && localVid) localVid.muted = Boolean(cmd.value);
      else cmd.value ? tvPlayer?.mute?.() : tvPlayer?.unMute?.();
    }
    if (cmd.action === "stopNext") {
      stopTvVideoImmediately();
      handleSongEnded();
    }
    if (cmd.action === "idle") {
      isTransitioning = false;
      waitingForManualPlay = false;
      currentSongMeta = null;
      pendingSong = null;
      stopTvVideoImmediately();
      showTvScreen("idle");
    }
  });
}

function handleSongEnded() {
  if (isTransitioning) return;
  isTransitioning = true;
  stopTvVideoImmediately();
  KaraokeSync.setProgress(null);

  const cur = currentSongMeta;
  if (cur) KaraokeSync.pushHistoryItem(cur);
  const congratsEl = document.getElementById("tv-congrats-name");
  if (congratsEl) congratsEl.innerText = cur ? `¡Un fuerte aplauso para ${cur.singer}!` : "¡Un fuerte aplauso!";
  showTvScreen("congrats");

  setTimeout(() => {
    const data = latestQueueMap || {};
    const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    if (!entries.length) {
      isTransitioning = false;
      currentSongMeta = null;
      pendingSong = null;
      waitingForManualPlay = false;
      KaraokeSync.setCurrent(null);
      showTvScreen("idle");
      return;
    }
    const [nextKey, nextSong] = entries[0];
    KaraokeSync.removeQueueItem(nextKey);
    KaraokeSync.setCurrent(nextSong);
    isTransitioning = false;
    if (autoStartEnabled) startCurrentVideo(nextSong);
    else showNextUpAndWait(nextSong);
  }, 4500);
}
```[cite: 9]

### Chequeo rápido al reemplazar
* Sube estos 4 archivos a `js/` y recarga con caché limpia (`Ctrl + Shift + R` en PC / cerrar navegador en móvil)[cite: 9, 10, 11, 12].
* En modo híbrido, busca un tema que tengas en `Videos/` y confirma que aparezca arriba con el badge `Local PC` y debajo los de YouTube[cite: 12].