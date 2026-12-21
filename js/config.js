// Configuración central: Firebase Realtime Database, YouTube Data API v3 y Árbitro LAN/Cloud (100% MANUAL)

const YOUTUBE_API_KEY = "AIzaSyAOhGMVHJXYoMtzozNw9c7lVZewl1F5zS4";
const DEFAULT_LAN_SERVER_URL = "https://10.144.249.234:8443";
const LAN_URL_STORAGE_KEY = "karaoke_lan_server_url_v1";

function normalizeLanUrl(rawUrl) {
  let clean = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return DEFAULT_LAN_SERVER_URL;
  if (!/^https?:\/\//i.test(clean)) clean = "https://" + clean;
  if (/:8443(\/|$)/i.test(clean)) {
    clean = clean.replace(/^http:\/\//i, "https://");
  }
  return clean;
}

function getLanServerUrl() {
  try {
    const p = new URLSearchParams(window.location.search);
    const fromQuery = p.get("lan");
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

window.getLanServerUrl = getLanServerUrl;
window.setLanServerUrl = setLanServerUrl;

const LAN_HEALTH_TIMEOUT_MS = 1800;
const PROGRESS_PUSH_MIN_MS = 900;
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

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeHtmlEntities(str) {
  const t = document.createElement("textarea");
  t.innerHTML = String(str || "");
  return t.value;
}

window.escapeHtml = escapeHtml;
window.decodeHtmlEntities = decodeHtmlEntities;

const KaraokeSync = (function () {
  const listeners = new Map();
  const MODE_STORAGE_KEY = "karaoke_manual_mode_v1";
  const SOLO_LOCAL_STORAGE_KEY = "karaoke_solo_local_search_v1";

  let manualMode = (() => {
    try {
      const saved = localStorage.getItem(MODE_STORAGE_KEY);
      return saved === "lan" ? "lan" : "cloud";
    } catch (e) {
      return "cloud";
    }
  })();

  let soloLocalManual = (() => {
    try {
      const saved = localStorage.getItem(SOLO_LOCAL_STORAGE_KEY);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch (e) {}
    return false;
  })();

  let lanReachable = false;
  let wanOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

  let healthInFlight = null;
  let firebaseConnected = null; // null = desconocido
  let lanClients = null;
  let lanLatencyMs = null;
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
  // Tras conectar a la LAN, el último comando que guarda el servidor es historia: no se ejecuta
  let lanSkipInitialCmd = true;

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
      soloLocal: soloLocalManual
    },
    command: null,
    audioCommand: null
  };

  // Rutas cuyo último valor se reenvía a quien se suscriba tarde (p. ej. al cambiar de vista)
  const NO_REPLAY = new Set([
    "karaoke/command",
    "karaoke/audioCommand",
    "karaoke/rtc",
    "karaoke/syncStatus",
    "karaoke/settings/soloLocal"
  ]);
  const lastValues = new Map();
  const seenCmdTs = [];

  function acceptCmd(cmd) {
    if (!cmd || !cmd.ts || seenCmdTs.includes(cmd.ts)) return false;
    seenCmdTs.push(cmd.ts);
    if (seenCmdTs.length > 60) seenCmdTs.shift();
    return true;
  }

  // ---- Mensajes de señalización del espejo en vivo (WebRTC) ----
  const RTC_ID_SEEN = new Set();
  const RTC_START_TS = Date.now();

  function deliverRtc(msg) {
    if (!msg || msg.type !== "rtc" || !msg.id || RTC_ID_SEEN.has(msg.id)) return;
    RTC_ID_SEEN.add(msg.id);
    if (RTC_ID_SEEN.size > 400) RTC_ID_SEEN.delete(RTC_ID_SEEN.values().next().value);
    emit("karaoke/rtc", msg);
  }

  async function sendRtc(partial) {
    const msg = { type: "rtc", id: Math.random().toString(36).slice(2) + Date.now().toString(36), ts: Date.now(), ...partial };
    if (manualMode === "lan") {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), 2200) : null;
      try {
        await fetch(`${LAN_SERVER_URL}/api/command`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl ? ctrl.signal : undefined,
          body: JSON.stringify(msg)
        });
      } catch (e) {}
      if (t) clearTimeout(t);
      return true;
    }
    if (HAS_FIREBASE && firebaseConnected !== false) {
      try {
        const ref = db.ref("karaoke/rtc").push();
        await ref.set(msg);
        setTimeout(() => ref.remove().catch(() => {}), 30000);
        return true;
      } catch (e) {}
    }
    return false;
  }

  function syncCacheFromPath(path, val) {
    if (path === "karaoke/current") cache.current = val || null;
    else if (path === "karaoke/queue") cache.queue = val && typeof val === "object" ? val : {};
    else if (path === "karaoke/history") cache.history = val && typeof val === "object" ? val : {};
    else if (path === "karaoke/progress") cache.progress = val || null;
    else if (path.startsWith("karaoke/settings/")) {
      const k = path.slice("karaoke/settings/".length);
      if (k !== "soloLocal" && val !== null && val !== undefined) cache.settings[k] = val;
    }
  }

  function emit(path, val) {
    if (!NO_REPLAY.has(path)) {
      lastValues.set(path, val);
      syncCacheFromPath(path, val);
    }
    const set = listeners.get(path);
    if (!set) return;
    const snap = { val: () => val };
    set.forEach((cb) => {
      try { cb(snap); } catch (e) {}
    });
  }

  function getStatus() {
    const effectiveSoloLocal = Boolean(soloLocalManual || !wanOnline);
    return {
      lanUrl: LAN_SERVER_URL,
      manualMode,
      lanReachable,
      wanOnline,
      soloLocalManual,
      effectiveSoloLocal,
      firebaseConnected,
      lanClients,
      lanLatencyMs,
      hasFirebase: HAS_FIREBASE,
      transportMode: manualMode
    };
  }

  function emitStatusIfChanged() {
    const st = getStatus();
    const sig = `${st.manualMode}|${st.lanReachable}|${st.wanOnline}|${st.soloLocalManual}|${st.lanUrl}|${st.firebaseConnected}|${st.lanClients}|${st.lanLatencyMs}`;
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

    sseConnecting = true;
    connCmdBaselined = false;
    try {
      const es = new EventSource(`${LAN_SERVER_URL}/api/events`);
      sseSource = es;

      es.onopen = () => {
        lanSkipInitialCmd = true;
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
          if (cmd && cmd.type === "rtc") { deliverRtc(cmd); return; }
          if (acceptCmd(cmd)) {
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

  // ---- Orden de conexión (modo + solo local) que viaja por el servidor LAN ----
  // El admin la publica al cambiar de modo o de "solo local". Los dispositivos que están
  // en LAN la reciben por SSE, aunque no tengan internet, y la aplican una sola vez (por ts).
  let lastConnCmdTs = 0;
  let connCmdBaselined = false; // el primer estado tras conectar solo fija la referencia

  function applySoloLocalLocal(value) {
    const v = Boolean(value);
    if (v === soloLocalManual) return;
    soloLocalManual = v;
    cache.settings.soloLocal = v;
    try { localStorage.setItem(SOLO_LOCAL_STORAGE_KEY, v ? "1" : "0"); } catch (e) {}
    emit("karaoke/settings/soloLocal", soloLocalManual);
    emitStatusIfChanged();
  }

  function handleConnCmd(cmd, fromSSE) {
    if (!cmd || typeof cmd !== "object") return;
    const ts = Number(cmd.ts) || 0;
    if (!fromSSE) { // lectura inicial: solo se toma como referencia, no se ejecuta
      if (ts > lastConnCmdTs) lastConnCmdTs = ts;
      return;
    }
    if (ts <= lastConnCmdTs) return;
    lastConnCmdTs = ts;
    if (typeof cmd.soloLocal === "boolean") applySoloLocalLocal(cmd.soloLocal);
    if ((cmd.mode === "cloud" || cmd.mode === "lan") && cmd.mode !== manualMode) {
      setMode(cmd.mode, { fromRemote: true }).catch(() => {});
    }
  }

  async function broadcastConnCmd() {
    if (manualMode !== "lan") return false;
    const cmd = { mode: manualMode, soloLocal: soloLocalManual, ts: Date.now() };
    return broadcastConnCmdObj(cmd);
  }

  async function broadcastConnCmdObj(cmd) {
    lastConnCmdTs = Math.max(lastConnCmdTs, cmd.ts);
    // Envío directo (no pasa por la cola de pushLanState: debe salir ya, antes de cambiar de modo)
    return postLanSettings({ connCmd: cmd });
  }

  // ---- Orden "actualizar todos los dispositivos" (Firebase + servidor LAN) ----
  let lastReloadTs = 0;
  let pendingReload = false;

  function isTvPlaying() {
    return document.body.classList.contains("video-playing") &&
      !document.getElementById("view-tv")?.classList.contains("hidden");
  }

  // Vuelve a bajar los archivos de la app saltándose la caché del navegador
  // (recargar la página no basta: el navegador puede reutilizar estilos viejos)
  async function refreshAppFiles() {
    const files = [...document.querySelectorAll('link[rel="stylesheet"], script[src]')]
      .map((el) => el.href || el.src)
      .filter((u) => u.startsWith(location.origin));
    files.push(location.href.split("#")[0]);
    const all = Promise.all(files.map((u) => fetch(u, { cache: "reload" }).catch(() => {})));
    await Promise.race([all, new Promise((r) => setTimeout(r, 6000))]);
  }

  async function doReload() {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then((r) => { if (r) r.update(); }).catch(() => {});
      }
    } catch (e) {}
    await refreshAppFiles();
    location.reload();
  }

  function requestAppReload() {
    if (isTvPlaying()) { pendingReload = true; return; } // la TV espera a que termine la canción
    doReload();
  }

  function handleReloadCmd(cmd, act) {
    if (!cmd || typeof cmd !== "object") return;
    const ts = Number(cmd.ts) || 0;
    if (!act) { if (ts > lastReloadTs) lastReloadTs = ts; return; }
    if (ts <= lastReloadTs) return;
    lastReloadTs = ts;
    requestAppReload();
  }

  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      if (pendingReload && !isTvPlaying()) { pendingReload = false; setTimeout(doReload, 800); }
    }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }

  async function postLanSettings(settingsObj) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2200) : null;
    try {
      const res = await fetch(`${LAN_SERVER_URL}/api/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          settings: settingsObj,
          transportMode: "lan",
          soloLocal: soloLocalManual,
          wanOnline
        })
      });
      if (t) clearTimeout(t);
      return res.ok;
    } catch (e) {
      if (t) clearTimeout(t);
      return false;
    }
  }

  async function reloadAll() {
    const cmd = { ts: Date.now() };
    lastReloadTs = cmd.ts;
    const jobs = [postLanSettings({ reloadCmd: cmd })];
    if (HAS_FIREBASE) jobs.push(db.ref("karaoke/settings/reloadCmd").set(cmd).then(() => true).catch(() => false));
    const results = await Promise.all(jobs);
    return results.some(Boolean);
  }

  function applyLanSnapshot(state, fromSSE = false) {
    if (!state || typeof state !== "object") return;

    const actOnConnCmd = fromSSE && connCmdBaselined;
    connCmdBaselined = true;
    if (state.settings && typeof state.settings === "object") {
      Object.entries(state.settings).forEach(([k, v]) => {
        if (k === "soloLocal") return;
        if (k === "connCmd") { handleConnCmd(v, actOnConnCmd); return; }
        if (k === "reloadCmd") { handleReloadCmd(v, actOnConnCmd); return; }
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

    const skipCmd = lanSkipInitialCmd;
    lanSkipInitialCmd = false;
    if (state.lastCommand) {
      if (skipCmd) {
        acceptCmd(state.lastCommand);
      } else if (!(state.lastCommand && state.lastCommand.type === "rtc") && acceptCmd(state.lastCommand)) {
        lastCmdTs = state.lastCommand.ts;
        cache.command = state.lastCommand;
        emit("karaoke/command", state.lastCommand);
      }
    }
  }

  async function checkLanHealth(force = false) {
    if (!force && Date.now() < lanCooldownUntil) {
      lanReachable = false;
      emitStatusIfChanged();
      return false;
    }
    if (healthInFlight) return healthInFlight;
    healthInFlight = (async () => {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), LAN_HEALTH_TIMEOUT_MS) : null;
      try {
        const t0 = Date.now();
        const res = await fetch(`${LAN_SERVER_URL}/health`, {
          cache: "no-store",
          signal: ctrl ? ctrl.signal : undefined
        });
        if (t) clearTimeout(t);
        lanReachable = Boolean(res && res.ok);
        lanLatencyMs = lanReachable ? Date.now() - t0 : null;
        if (lanReachable) {
          try {
            const j = await res.json();
            lanClients = typeof j.clients === "number" ? j.clients : null;
          } catch (e) { lanClients = null; }
        } else {
          lanClients = null;
        }
        if (lanReachable) {
          lanCooldownUntil = 0;
          if (manualMode === "lan") connectSSE();
        } else {
          lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
        }
      } catch (e) {
        if (t) clearTimeout(t);
        lanReachable = false;
        lanClients = null;
        lanLatencyMs = null;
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
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2200) : null;
    try {
      const res = await fetch(`${LAN_SERVER_URL}/api/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          ...patch,
          transportMode: "lan",
          soloLocal: soloLocalManual,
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
      "karaoke/settings/audioVolume",
      "karaoke/settings/tvScreen"
    ];
    paths.forEach((p) => {
      const isCmdPath = p === "karaoke/command" || p === "karaoke/audioCommand";
      let first = true;
      db.ref(p).on("value", (snap) => {
        const isFirst = first;
        first = false;
        if (manualMode === "lan") return;
        const val = snap.val();
        // El primer valor de un comando es historia vieja: no se ejecuta
        if (isFirst && isCmdPath) return;
        if (p === "karaoke/command" && !acceptCmd(val)) return;
        emit(p, val);
      });
    });

    db.ref(".info/connected").on("value", (snap) => {
      firebaseConnected = snap.val() === true;
      emitStatusIfChanged();
    });

    db.ref("karaoke/rtc").on("child_added", (snap) => {
      const m = snap.val();
      if (m && Number(m.ts) > RTC_START_TS - 3000) deliverRtc(m);
    });

    let reloadFirst = true;
    db.ref("karaoke/settings/reloadCmd").on("value", (snap) => {
      handleReloadCmd(snap.val(), !reloadFirst);
      reloadFirst = false;
    });

    db.ref("karaoke/settings/manualMode").on("value", (snap) => {
      const remoteMode = snap.val();
      if (remoteMode !== "lan" && remoteMode !== "cloud") return;
      if (remoteMode === manualMode || applyingRemoteMode) return;
      applyingRemoteMode = true;
      setMode(remoteMode, { fromRemote: true }).finally(() => {
        applyingRemoteMode = false;
      });
    });

    db.ref("karaoke/settings/soloLocal").on("value", (snap) => {
      const remoteSolo = snap.val() === true;
      if (remoteSolo === soloLocalManual) return;
      soloLocalManual = remoteSolo;
      cache.settings.soloLocal = remoteSolo;
      try { localStorage.setItem(SOLO_LOCAL_STORAGE_KEY, remoteSolo ? "1" : "0"); } catch (e) {}
      emit("karaoke/settings/soloLocal", soloLocalManual);
      emitStatusIfChanged();
    });
  }

  function on(path, cb) {
    if (!listeners.has(path)) listeners.set(path, new Set());
    listeners.get(path).add(cb);
    if (path === "karaoke/syncStatus") cb({ val: () => getStatus() });
    else if (path === "karaoke/settings/soloLocal") cb({ val: () => soloLocalManual });
    else if (!NO_REPLAY.has(path) && lastValues.has(path)) {
      const v = lastValues.get(path);
      try { cb({ val: () => v }); } catch (e) {}
    }
  }

  async function setMode(nextMode, opts = {}) {
    const mode = nextMode === "lan" ? "lan" : "cloud";
    const fromRemote = Boolean(opts && opts.fromRemote);
    // Antes de salir de LAN, avisa por el servidor local a los dispositivos que no tienen internet
    if (!fromRemote && manualMode === "lan" && mode === "cloud") {
      try {
        await Promise.race([
          broadcastConnCmdObj({ mode: "cloud", soloLocal: soloLocalManual, ts: Date.now() }),
          new Promise((r) => setTimeout(r, 2500))
        ]);
      } catch (e) {}
    }
    manualMode = mode;
    try { localStorage.setItem(MODE_STORAGE_KEY, mode); } catch (e) {}

    if (!fromRemote && HAS_FIREBASE) {
      db.ref("karaoke/settings/manualMode").set(mode).catch(() => {});
    }

    if (mode === "lan") {
      lanCooldownUntil = 0;
      pendingLanPatch = null;
      lanSkipInitialCmd = true;
      closeSSE(); // reconecta si cambió la URL del servidor
      await checkLanHealth(true);
      if (lanReachable) {
        connectSSE();
        try {
          const stRes = await fetch(`${LAN_SERVER_URL}/api/state`, { cache: "no-store" });
          if (stRes.ok) applyLanSnapshot(await stRes.json(), false);
        } catch (e) {}
      }
    } else {
      closeSSE();
      pendingLanPatch = null;
      if (HAS_FIREBASE) {
        db.ref("karaoke").once("value").then((snap) => {
          const data = snap.val();
          if (!data) return;
          if ("current" in data) emit("karaoke/current", data.current || null);
          if ("queue" in data) emit("karaoke/queue", data.queue || {});
          if ("history" in data) emit("karaoke/history", data.history || {});
          if ("progress" in data) emit("karaoke/progress", data.progress || null);
          if (data.settings) {
            Object.entries(data.settings).forEach(([k, v]) => {
              if (k !== "soloLocal") emit(`karaoke/settings/${k}`, v);
            });
          }
        }).catch(() => {});
      }
    }

    emitStatusIfChanged();
    return getStatus();
  }

  async function setSoloLocal(enabled) {
    soloLocalManual = Boolean(enabled);
    cache.settings.soloLocal = soloLocalManual;
    try { localStorage.setItem(SOLO_LOCAL_STORAGE_KEY, soloLocalManual ? "1" : "0"); } catch (e) {}

    if (HAS_FIREBASE) {
      db.ref("karaoke/settings/soloLocal").set(soloLocalManual).catch(() => {});
    }
    if (manualMode === "lan") {
      pushLanState({ settings: { soloLocal: soloLocalManual } }).catch(() => {});
      broadcastConnCmd().catch(() => {});
    }

    emit("karaoke/settings/soloLocal", soloLocalManual);
    emitStatusIfChanged();
    return getStatus();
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
    let key = "q_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    let ref = null;
    if (manualMode !== "lan" && HAS_FIREBASE) {
      ref = db.ref("karaoke/queue").push();
      if (ref.key) key = ref.key;
    }
    cache.queue = { ...(cache.queue || {}), [key]: item };
    emit("karaoke/queue", cache.queue);
    if (manualMode === "lan") {
      await pushLanState({ queue: cache.queue });
      return;
    }
    if (ref) return ref.set(item).catch(() => {});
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
    let key = "h_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    let ref = null;
    if (manualMode !== "lan" && HAS_FIREBASE) {
      ref = db.ref("karaoke/history").push();
      if (ref.key) key = ref.key;
    }
    cache.history = { ...(cache.history || {}), [key]: item };
    emit("karaoke/history", cache.history);
    if (manualMode === "lan") {
      await pushLanState({ history: cache.history });
      return;
    }
    if (ref) return ref.set(item).catch(() => {});
  }

  async function removeHistoryItem(key) {
    const next = { ...(cache.history || {}) };
    delete next[key];
    cache.history = next;
    emit("karaoke/history", cache.history);
    if (manualMode === "lan") {
      await pushLanState({ history: cache.history });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/history/" + key).remove().catch(() => {});
  }

  async function clearHistory() {
    cache.history = {};
    emit("karaoke/history", cache.history);
    if (manualMode === "lan") {
      await pushLanState({ history: {} });
      return;
    }
    if (HAS_FIREBASE) return db.ref("karaoke/history").remove().catch(() => {});
  }

  async function setProgress(prog, opts = {}) {
    cache.progress = prog || null;
    emit("karaoke/progress", cache.progress);
    const now = Date.now();
    if (prog && !(opts && opts.force) && now - lastProgressPushTs < PROGRESS_PUSH_MIN_MS) return;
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
    if (key === "soloLocal") return setSoloLocal(Boolean(val));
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
    acceptCmd(cmd); // marca el comando propio para ignorar su eco
    cache.command = cmd;
    emit("karaoke/command", cmd);
    if (manualMode === "lan") {
      if (!lanReachable || Date.now() < lanCooldownUntil) {
        const ok = await checkLanHealth(true);
        if (!ok) return false;
      }
      try {
        const res = await fetch(`${LAN_SERVER_URL}/api/command`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cmd)
        });
        return Boolean(res && res.ok);
      } catch (e) {
        lanReachable = false;
        lanCooldownUntil = Date.now() + LAN_FAILURE_COOLDOWN_MS;
        emitStatusIfChanged();
        return false;
      }
    }
    if (HAS_FIREBASE) return db.ref("karaoke/command").set(cmd).catch(() => {});
  }

  async function sendAudioCommand(action) {
    // En LAN viaja como un comando normal; en nube usa su propia ruta
    if (manualMode === "lan") return sendCommand(action, null);
    if (HAS_FIREBASE) return db.ref("karaoke/audioCommand").set({ action, ts: Date.now() }).catch(() => {});
  }

  async function fetchLocalCatalog(queryText = "") {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), 2500) : null;
    try {
      const res = await fetch(`${LAN_SERVER_URL}/catalog.json`, {
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined
      });
      if (t) clearTimeout(t);
      if (!res.ok) return [];
      const data = await res.json();
      const list = Array.isArray(data) ? data : (Array.isArray(data.videos) ? data.videos : []);
      const q = normalizeMediaText(queryText);
      if (!q) return list;

      const tokens = q.split(" ").filter(Boolean);
      return list.filter((item) => {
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
      checkLanHealth(false);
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
    removeHistoryItem,
    clearHistory,
    sendAudioCommand,
    setProgress,
    reloadAll,
    refreshAppFiles,
    sendRtc,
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
  const stars = ["✦", "✧"];
  for (let i = 0; i < 18; i++) {
    const p = document.createElement("div");
    p.className = "particle particle-star";
    p.textContent = stars[i % 2];
    p.style.fontSize = (9 + Math.random() * 8).toFixed(1) + "px";
    p.style.left = Math.random() * 100 + "%";
    p.style.animationDelay = Math.random() * 12 + "s";
    p.style.animationDuration = (9 + Math.random() * 9) + "s";
    container.appendChild(p);
  }
})();

// App instalada (celular/tablet): al abrirla cada dispositivo entra a su vista
//  - celular → Admin, tablet → Tablet. Se puede forzar con localStorage "karaoke_default_view" (admin|guest|tv|teleprompter)
//  - solo una vez por apertura, para que el botón "Inicio" siga funcionando
(function launchDefaultView() {
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get("modo") || q.get("lan")) return;
    const standalone = (window.matchMedia && (matchMedia("(display-mode: standalone)").matches ||
      matchMedia("(display-mode: fullscreen)").matches)) || window.navigator.standalone === true;
    if (!standalone || sessionStorage.getItem("karaoke_launch_done")) return;
    sessionStorage.setItem("karaoke_launch_done", "1");
    let view = localStorage.getItem("karaoke_default_view");
    if (!view) view = Math.min(screen.width, screen.height) < 600 ? "admin" : "guest";
    if (view && view !== "guest") window.location.replace(`${window.location.pathname}?modo=${view}`);
  } catch (e) {}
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

// ---- Íconos SVG (sprite en index.html) y estado vacío de la cola ----
function icon(id) {
  return `<svg class="ic" aria-hidden="true"><use href="#i-${id}"/></svg>`;
}
function emptyQueueHtml() {
  return `<div class="queue-empty"><span class="queue-empty-ic">${icon("notes-leaf")}</span><strong>La fila está vacía</strong><small>¡Sé el primero en anotarte!</small></div>`;
}
window.icon = icon;
window.emptyQueueHtml = emptyQueueHtml;

// ---- Animación liquid glass al presionar botones ----
(function bindLiquidPress() {
  const SEL = ".btn-primary,.btn-secondary,.btn-outline,.btn-danger,.tab-btn,.fs-btn,.view-menu-toggle,.view-menu-items a";
  document.addEventListener("pointerdown", (e) => {
    const el = e.target.closest ? e.target.closest(SEL) : null;
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--px", ((e.clientX - r.left) / Math.max(r.width, 1)) * 100 + "%");
    el.style.setProperty("--py", ((e.clientY - r.top) / Math.max(r.height, 1)) * 100 + "%");
    el.classList.remove("lg-press");
    void el.offsetWidth;
    el.classList.add("lg-press");
    clearTimeout(el._lgT);
    el._lgT = setTimeout(() => el.classList.remove("lg-press"), 700);
  }, { passive: true });
})();
