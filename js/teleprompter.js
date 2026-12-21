// Teleprompter = espejo de la TV: reproductor propio SIN sonido y SIN controles,
// que se sincroniza con el tiempo/estado que publica la TV (karaoke/progress).
let tpInitialized = false;
let tpLastSong = null;
let tpLastProgress = null;

// ---- Espejo de video (YouTube o video local) ----
let tpYt = null;
let tpYtReady = false;
let tpYtCreating = false;
let tpMirrorKey = null;
const TP_MIRROR_KEY = "karaoke_tp_mirror_v1";
let tpMirrorEnabled = (() => { try { return localStorage.getItem(TP_MIRROR_KEY) === "1"; } catch (e) { return false; } })();
let tpFloatTimer = null;
const TP_SRC_KEY = "karaoke_tp_src_v1";
let tpSource = (() => { try { return localStorage.getItem(TP_SRC_KEY) === "rtc" ? "rtc" : "yt"; } catch (e) { return "yt"; } })();
let tpRtcFailedFor = null; // canción para la que el espejo en vivo no conectó (se usa YouTube)
let tpToastTimer = null;

function tpToast(text) {
  const el = document.getElementById("tp-toast");
  if (!el) return;
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(tpToastTimer);
  tpToastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}

function setTpSource(src) {
  tpSource = src === "rtc" ? "rtc" : "yt";
  try { localStorage.setItem(TP_SRC_KEY, tpSource); } catch (e) {}
  tpRtcFailedFor = null;
  document.getElementById("tp-src-yt")?.classList.toggle("active", tpSource === "yt");
  document.getElementById("tp-src-rtc")?.classList.toggle("active", tpSource === "rtc");
  if (typeof window.rtcViewStop === "function") window.rtcViewStop();
  tpMirrorKey = null;
  renderTpMirror();
}
let tpProgTs = null;
let tpProgRecvAt = 0;
let tpLastSeekAt = 0; // evita saltos en cadena mientras YouTube recarga el buffer
const TP_DRIFT_MAX = 0.8; // segundos de diferencia tolerados antes de re-sincronizar
const TP_SEEK_LEAD = 0.5; // al saltar, YouTube tarda ~0.5 s en reanudar: se adelanta ese tiempo
const TP_LOAD_LEAD = 1.0; // idem al cargar un video nuevo

function tpExpectedTime(prog) {
  const base = Number(prog.currentTime) || 0;
  if (prog.playerState !== 1) return base;
  // Tiempo en la TV al llegar el dato + lo transcurrido desde que llegó
  const dt = Math.max(0, (Date.now() - tpProgRecvAt) / 1000);
  return base + Math.min(dt, 4);
}

function tpLocalEl() {
  return document.getElementById("tp-local-video");
}

function ensureTpYt() {
  if (tpYt || tpYtCreating) return;
  if (typeof YT === "undefined" || typeof YT.Player !== "function") {
    setTimeout(() => { if (tpMirrorKey) renderTpMirror(); }, 500);
    return;
  }
  tpYtCreating = true;
  tpYt = new YT.Player("tp-player", {
    height: "100%",
    width: "100%",
    playerVars: {
      autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1,
      iv_load_policy: 3, playsinline: 1, mute: 1, origin: window.location.origin
    },
    events: {
      onReady: () => {
        tpYtReady = true;
        tpYtCreating = false;
        try { tpYt.mute(); } catch (e) {}
        const iframe = document.getElementById("tp-player");
        if (iframe) iframe.setAttribute("tabindex", "-1");
        tpMirrorKey = null; // fuerza a cargar el video actual
        renderTpMirror();
      },
      onError: () => { /* el espejo nunca decide nada: manda la TV */ }
    }
  });
}

function stopTpMirror() {
  tpMirrorKey = null;
  if (typeof window.rtcViewStop === "function") window.rtcViewStop();
  const tt = document.getElementById("tp-toast");
  if (tt) { delete tt.dataset.okShown; tt.classList.add("hidden"); }
  try { if (tpYtReady) tpYt.stopVideo(); } catch (e) {}
  const v = tpLocalEl();
  if (v) {
    try { v.pause(); } catch (e) {}
    if (v.getAttribute("src")) { v.removeAttribute("src"); v.load(); }
  }
}

function syncTpMirror(cur, prog) {
  const local = typeof isLocalSong === "function" && isLocalSong(cur);
  const expected = tpExpectedTime(prog);
  const wantPlay = prog.playerState === 1 || prog.playerState === 3;
  const iframe = document.getElementById("tp-player");
  const v = tpLocalEl();

  if (local) {
    const url = resolveSafeLocalUrl(cur);
    const key = `local:${url}`;
    iframe?.classList.add("hidden");
    v?.classList.remove("hidden");
    if (!v) return;
    v.muted = true;
    if (tpMirrorKey !== key) {
      try { if (tpYtReady) tpYt.stopVideo(); } catch (e) {}
      tpMirrorKey = key;
      v.src = url;
      v.addEventListener("loadedmetadata", () => {
        try { v.currentTime = Math.max(0, expected); } catch (e) {}
      }, { once: true });
      v.load();
      v.play().catch(() => {});
      return;
    }
    if (Math.abs((v.currentTime || 0) - expected) > (wantPlay ? TP_DRIFT_MAX : 0.5) && v.readyState >= 1) {
      try { v.currentTime = Math.max(0, expected + (wantPlay ? 0.15 : 0)); } catch (e) {}
    }
    if (wantPlay && v.paused) v.play().catch(() => {});
    if (!wantPlay && !v.paused) v.pause();
    return;
  }

  // YouTube
  if (!cur.videoId) return;
  v?.classList.add("hidden");

  // Fuente "Red local en vivo": recibe la pantalla de la TV por WebRTC (sin descargar el video otra vez)
  if (tpSource === "rtc" && typeof window.rtcViewStart === "function" && tpRtcFailedFor !== `yt:${cur.videoId}`) {
    iframe?.classList.add("hidden");
    try { if (tpYtReady) tpYt.stopVideo(); } catch (e) {}
    const st = window.rtcViewState();
    if (st === "failed") {
      tpRtcFailedFor = `yt:${cur.videoId}`;
      window.rtcViewResetFailure();
      tpToast("Sin señal en vivo de la TV: usando YouTube");
      tpMirrorKey = null;
      setTimeout(renderTpMirror, 0);
      return;
    }
    if (tpMirrorKey !== "rtc") {
      tpMirrorKey = "rtc";
      window.rtcViewStart();
      tpToast("Conectando con la TV…");
    } else if (st === "connected" && !document.getElementById("tp-toast")?.dataset.okShown) {
      const t = document.getElementById("tp-toast");
      if (t) t.dataset.okShown = "1";
      tpToast("Espejo en vivo conectado");
    }
    return;
  }
  iframe?.classList.remove("hidden");
  ensureTpYt();
  if (!tpYtReady) return;
  const key = `yt:${cur.videoId}`;
  try { tpYt.mute(); } catch (e) {}
  if (tpMirrorKey !== key) {
    tpMirrorKey = key;
    if (v && v.getAttribute("src")) { v.pause(); v.removeAttribute("src"); v.load(); }
    tpLastSeekAt = Date.now();
    tpYt.loadVideoById({ videoId: cur.videoId, startSeconds: Math.max(0, expected + TP_LOAD_LEAD) });
    return;
  }
  const t = typeof tpYt.getCurrentTime === "function" ? tpYt.getCurrentTime() : 0;
  const st = typeof tpYt.getPlayerState === "function" ? tpYt.getPlayerState() : -1;
  const settled = Date.now() - tpLastSeekAt > 3500 && st !== 3;
  if (settled && Math.abs(t - expected) > (wantPlay ? TP_DRIFT_MAX : 0.5)) {
    tpLastSeekAt = Date.now();
    tpYt.seekTo(Math.max(0, expected + (wantPlay ? TP_SEEK_LEAD : 0)), true);
  }
  if (wantPlay && st !== 1 && st !== 3) tpYt.playVideo();
  if (!wantPlay && st === 1) tpYt.pauseVideo();
}

function formatTpTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function showTpScreen(screen) {
  const viewTp = document.getElementById("view-teleprompter");
  ["tp-idle", "tp-live", "tp-congrats", "tp-next-up"].forEach((id) => {
    document.getElementById(id)?.classList.add("hidden");
  });
  document.getElementById("tp-watermark")?.classList.add("hidden");

  if (screen === "live") {
    // Espejo de video a pantalla completa
    viewTp?.classList.add("tp-playing", "tp-fullscreen-video");
    document.body.classList.add("video-playing");
    document.getElementById("tp-watermark")?.classList.remove("hidden");
  } else {
    viewTp?.classList.remove("tp-playing", "tp-fullscreen-video");
    document.body.classList.remove("video-playing");
    stopTpMirror();
    if (screen === "info") document.getElementById("tp-live")?.classList.remove("hidden"); // tarjeta simple (espejo apagado)
    if (screen === "idle") document.getElementById("tp-idle")?.classList.remove("hidden");
    if (screen === "congrats") document.getElementById("tp-congrats")?.classList.remove("hidden");
    if (screen === "next") document.getElementById("tp-next-up")?.classList.remove("hidden");
  }
}

function isFullscreenNow() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function updateTpToggleUI() {
  const btn = document.getElementById("btn-tp-start-audio");
  if (btn) {
    btn.classList.toggle("is-armed", tpMirrorEnabled);
    btn.innerHTML = tpMirrorEnabled
      ? `${icon("check")}<span>Espejo activo · Desactivar</span>`
      : `${icon("fullscreen")}<span>Activar espejo en pantalla completa</span>`;
    btn.setAttribute("aria-pressed", tpMirrorEnabled ? "true" : "false");
  }
  const live = document.getElementById("btn-tp-live-toggle");
  if (live) live.innerHTML = `${icon("fullscreen")}<span>Activar espejo de video</span>`;
  const fl = document.getElementById("tp-mirror-float");
  if (fl) fl.innerHTML = `${icon("stop")}<span>Desactivar espejo</span>`;
}

function setTpMirror(on, opts = {}) {
  tpMirrorEnabled = Boolean(on);
  try { localStorage.setItem(TP_MIRROR_KEY, tpMirrorEnabled ? "1" : "0"); } catch (e) {}
  const hint = document.getElementById("tp-fs-hint");
  if (tpMirrorEnabled) {
    if (opts.gesture && typeof window.enterFullscreen === "function") window.enterFullscreen();
    if (hint && opts.gesture) {
      setTimeout(() => {
        hint.textContent = isFullscreenNow()
          ? "Pantalla completa activada. El espejo se mostrará cuando empiece la canción."
          : "Este navegador no permite pantalla completa desde aquí (en iPhone/iPad usa Compartir → Añadir a pantalla de inicio). El espejo funciona igual.";
        hint.classList.remove("hidden");
      }, 350);
    }
  } else {
    if (isFullscreenNow()) {
      try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (e) {}
    }
    if (hint) {
      hint.textContent = "Espejo desactivado: no se descarga video. Verás una tarjeta con la canción y el tiempo.";
      hint.classList.remove("hidden");
    }
    document.getElementById("tp-mirror-float")?.classList.remove("show");
  }
  updateTpToggleUI();
  tpMirrorKey = null;
  renderTpMirror();
}

function renderTpMirror() {
  const nowEl = document.getElementById("tp-now-playing");
  const cur = tpLastSong;
  const prog = tpLastProgress;

  if (!cur) {
    if (nowEl) nowEl.innerText = "Esperando canción...";
    showTpScreen("idle");
    return;
  }

  if (nowEl) nowEl.innerHTML = `<strong>${escapeHtml(cur.singer || "Invitado")}</strong><br>${escapeHtml(cur.title || "")}`;

  const isActiveVideo =
    prog &&
    prog.videoId === cur.videoId &&
    (prog.playerState === 1 || prog.playerState === 2 || prog.playerState === 3);

  if (isActiveVideo) {
    const singerEl = document.getElementById("tp-live-singer");
    const titleEl = document.getElementById("tp-live-title");
    const statusEl = document.getElementById("tp-live-status");
    const thumbEl = document.getElementById("tp-live-thumb");
    const barEl = document.getElementById("tp-progress-fill");
    const timeEl = document.getElementById("tp-progress-time");

    if (singerEl) singerEl.innerText = prog.singer || cur.singer || "Cantando ahora";
    if (titleEl) titleEl.innerText = prog.title || cur.title || "";
    if (statusEl) {
      statusEl.innerText = prog.playerState === 2 ? "En pausa en TV" : (tpMirrorEnabled ? "En vivo en TV (sin audio)" : "Cantando en TV · espejo apagado");
    }
    if (thumbEl) {
      const isYt = cur.videoId && cur.source !== "local" && !String(cur.videoId).startsWith("local_");
      thumbEl.src = isYt ? `https://img.youtube.com/vi/${cur.videoId}/hqdefault.jpg` : (cur.thumb || "icons/icon-192.png");
    }

    const duration = Number(prog.duration) || 0;
    const elapsed = prog.ts ? Math.max(0, (Date.now() - prog.ts) / 1000) : 0;
    const currentSec =
      prog.playerState === 1
        ? Math.min(duration || Infinity, (Number(prog.currentTime) || 0) + elapsed)
        : (Number(prog.currentTime) || 0);

    if (barEl && duration > 0) {
      barEl.style.width = `${Math.min(100, Math.max(0, (currentSec / duration) * 100))}%`;
    }
    if (timeEl) {
      timeEl.innerText = duration > 0
        ? `${formatTpTime(currentSec)} / ${formatTpTime(duration)}`
        : formatTpTime(currentSec);
    }

    if (tpMirrorEnabled) {
      showTpScreen("live");
      syncTpMirror(cur, prog);
    } else {
      showTpScreen("info");
    }
    return;
  }

  const nextSinger = document.getElementById("tp-next-singer");
  const nextTitle = document.getElementById("tp-next-song-title");
  if (nextSinger) nextSinger.innerText = cur.singer || "Siguiente cantante";
  if (nextTitle) nextTitle.innerText = cur.title || "";
  showTpScreen("next");
}

function initTeleprompter() {
  // El botón de la vista es un interruptor: activa/desactiva el espejo (y la pantalla completa)
  const btnStart = document.getElementById("btn-tp-start-audio");
  if (btnStart && !btnStart.dataset.bound) {
    btnStart.dataset.bound = "true";
    btnStart.addEventListener("click", () => setTpMirror(!tpMirrorEnabled, { gesture: true }));
  }
  const liveBtn = document.getElementById("btn-tp-live-toggle");
  if (liveBtn && !liveBtn.dataset.bound) {
    liveBtn.dataset.bound = "true";
    liveBtn.addEventListener("click", () => setTpMirror(true, { gesture: true }));
  }
  const floatBtn = document.getElementById("tp-mirror-float");
  if (floatBtn && !floatBtn.dataset.bound) {
    floatBtn.dataset.bound = "true";
    floatBtn.addEventListener("click", (e) => { e.stopPropagation(); setTpMirror(false); });
  }
  // Tocar el video muestra, unos segundos, el botón para apagar el espejo
  const shield = document.getElementById("tp-mirror-shield");
  if (shield && !shield.dataset.bound) {
    shield.dataset.bound = "true";
    shield.addEventListener("click", () => {
      if (!floatBtn) return;
      floatBtn.classList.add("show");
      clearTimeout(tpFloatTimer);
      tpFloatTimer = setTimeout(() => floatBtn.classList.remove("show"), 4000);
    });
  }
  const srcYt = document.getElementById("tp-src-yt");
  const srcRtc = document.getElementById("tp-src-rtc");
  if (srcYt && !srcYt.dataset.bound) {
    srcYt.dataset.bound = "true";
    srcYt.addEventListener("click", () => setTpSource("yt"));
  }
  if (srcRtc && !srcRtc.dataset.bound) {
    srcRtc.dataset.bound = "true";
    srcRtc.addEventListener("click", () => setTpSource("rtc"));
  }
  srcYt?.classList.toggle("active", tpSource === "yt");
  srcRtc?.classList.toggle("active", tpSource === "rtc");
  updateTpToggleUI();

  if (tpInitialized) {
    renderTpMirror();
    return;
  }
  tpInitialized = true;

  // Usa KaraokeSync para funcionar igual en modo Nube y en modo LAN
  KaraokeSync.on("karaoke/queue", (snap) => {
    const items = Object.values(snap.val() || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
    const qDiv = document.getElementById("tp-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((it, i) => `<div class="tv-queue-item"><strong>${i + 1}. ${escapeHtml(it.singer)}</strong><br>${escapeHtml(it.title)}</div>`).join("")
        : emptyQueueHtml();
    }
  });

  KaraokeSync.on("karaoke/current", (snap) => {
    tpLastSong = snap.val();
    renderTpMirror();
  });

  KaraokeSync.on("karaoke/progress", (snap) => {
    tpLastProgress = snap.val();
    const ts = tpLastProgress && tpLastProgress.ts;
    if (ts !== tpProgTs) { tpProgTs = ts; tpProgRecvAt = Date.now(); }
    renderTpMirror();
  });

  setInterval(() => {
    if (tpLastSong && tpLastProgress && tpLastProgress.playerState === 1) {
      renderTpMirror();
    }
  }, 1000);
}
