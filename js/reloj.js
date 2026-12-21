// ============================================================
// Control desde el reloj (o desde los controles de música del celular)
// ------------------------------------------------------------
// Idea: el panel admin se "disfraza" de reproductor de música.
// Para eso reproduce un audio en silencio y le dice al celular, con la
// Media Session API, qué "canción" está sonando. El celular muestra eso en
// la notificación de música, y el reloj (que controla la música del
// celular) muestra el mismo título y envía play/pausa/siguiente/anterior.
// Cada botón del reloj se traduce a un comando que el admin ya sabía enviar.
// ============================================================

let watchControlOn = false;
let watchAudioEl = null;
let watchListenersBound = false;
let watchCurrent = null;   // canción actual (karaoke/current)
let watchQueue = {};       // cola (karaoke/queue)
let watchProgress = null;  // progreso del video (karaoke/progress)
let watchTvScreen = "";    // pantalla de la TV: idle, next, player, congrats
let watchLastActionTs = 0;
let watchSelfPausing = false; // true mientras somos nosotros quienes pausamos el audio silencioso
let watchFocusLost = false;
let watchOptimisticUntil = 0; // tras un toque, se ignoran unos segundos los reportes atrasados de la TV   // otra app (WhatsApp, YouTube…) se quedó con el control de música

// Crea en memoria un archivo WAV de 10 segundos en silencio (no hay que guardar ningún archivo)
function buildSilentWavUrl(seconds = 10) {
  const sampleRate = 8000;
  const numSamples = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + numSamples);
  const v = new DataView(buffer);
  const writeStr = (offset, str) => { for (let i = 0; i < str.length; i++) v.setUint8(offset + i, str.charCodeAt(i)); };
  writeStr(0, "RIFF"); v.setUint32(4, 36 + numSamples, true); writeStr(8, "WAVE");
  writeStr(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  writeStr(36, "data"); v.setUint32(40, numSamples, true);
  for (let i = 0; i < numSamples; i++) v.setUint8(44 + i, 128); // 128 = silencio en audio de 8 bits
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

function watchSortedQueue() {
  return Object.values(watchQueue || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
}

// ¿En qué momento está la fiesta? La TV lo publica; si no ha llegado, se deduce
function watchStage() {
  if (!watchCurrent) return "idle";
  if (watchTvScreen === "next" || watchTvScreen === "player" || watchTvScreen === "congrats") return watchTvScreen;
  const p = watchProgress;
  if (p && p.videoId === watchCurrent.videoId && (p.playerState === 1 || p.playerState === 2)) return "player";
  return "next";
}

function watchIsPaused() {
  return Boolean(watchProgress && watchProgress.playerState === 2);
}

// Actualiza lo que se ve en el reloj y en la notificación del celular
function updateWatchDisplay() {
  if (!watchControlOn || !("mediaSession" in navigator)) return;
  const stage = watchStage();
  const next = watchSortedQueue()[0];
  const nextTxt = next ? `Sigue: ${next.singer || "Invitado"}` : "Cola vacía";
  const cur = watchCurrent || {};
  let title = "Karaoke Aleja & Juanse";
  let artist = "";

  if (stage === "idle") {
    const n = watchSortedQueue().length;
    title = n ? `${n} en cola · ▶ para iniciar` : "Esperando canciones";
    artist = next ? `Primero: ${next.singer || "Invitado"} — ${next.title || ""}` : "Karaoke Aleja & Juanse";
  } else if (stage === "next") {
    title = `🎤 Llamando: ${cur.singer || "Invitado"}`;
    artist = `${cur.title || ""} · ▶ para lanzar`;
  } else if (stage === "player") {
    title = `${watchIsPaused() ? "⏸ " : ""}${cur.title || "Canción"}`;
    artist = `${cur.singer || "Invitado"} · ${nextTxt}`;
  } else if (stage === "congrats") {
    title = `👏 Aplausos para ${cur.singer || "Invitado"}`;
    artist = nextTxt;
  }

  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist,
      album: "Karaoke Boda",
      artwork: [
        { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" }
      ]
    });
    const tvPaused = stage === "player" && watchIsPaused();
    navigator.mediaSession.playbackState = tvPaused ? "paused" : "playing";
  } catch (e) {}
  syncWatchAudio();
}

// El ícono de play/pausa del reloj sigue al audio silencioso del celular (no a lo que le digamos).
// Por eso el audio se pausa cuando el video de la TV está en pausa y suena el resto del tiempo.
// En "llamando" y "espera" se deja sonando para que Android no congele la app en segundo plano.
function syncWatchAudio() {
  if (!watchAudioEl || !watchControlOn || watchFocusLost) return;
  const shouldPause = watchStage() === "player" && watchIsPaused();
  if (shouldPause && !watchAudioEl.paused) {
    watchSelfPausing = true;
    watchAudioEl.pause();
  } else if (!shouldPause && watchAudioEl.paused) {
    watchAudioEl.play().catch(() => {});
  }
}

// Si otra app se quedó con la música, el primer toque en el reloj solo recupera el control
function watchRecoverFocus() {
  if (!watchFocusLost || !watchAudioEl) return false;
  watchFocusLost = false;
  watchAudioEl.play().catch(() => {});
  updateWatchDisplay();
  return true;
}

// El reloj a veces envía el mismo toque dos veces seguidas: se ignora el repetido
function watchDebounced() {
  const now = Date.now();
  if (now - watchLastActionTs < 400) return true;
  watchLastActionTs = now;
  return false;
}

// Botón grande del reloj (play o pausa): hace lo más lógico según la pantalla de la TV
function watchMainButton() {
  if (watchDebounced()) return;
  if (watchRecoverFocus()) return;
  const stage = watchStage();
  if (stage === "player") {
    // La TV decide si pausa o reanuda; aquí solo se adelanta lo que muestra el reloj
    sendCommand("toggle");
    watchProgress = { ...(watchProgress || {}), playerState: watchIsPaused() ? 1 : 2 };
    watchOptimisticUntil = Date.now() + 2500;
    updateWatchDisplay();
  }
  else if (stage === "congrats") return; // la TV ya está pasando al siguiente sola
  else sendCommand("play"); // llamando: lanza su canción · espera: lanza la primera de la cola
}

function watchNextButton() {
  if (watchDebounced()) return;
  if (watchRecoverFocus()) return;
  const stage = watchStage();
  if (stage === "player") stopAndGoToNextTurn(); // aplauso y llama al siguiente
  else if (stage === "next") playNext();          // la persona llamada no apareció: llama al siguiente
  else if (stage === "idle") sendCommand("play");
}

function watchPrevButton() {
  if (watchDebounced()) return;
  if (watchRecoverFocus()) return;
  playPrevious();
}

function bindWatchHandlers() {
  if (!("mediaSession" in navigator)) return;
  const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {} };
  set("play", watchMainButton);
  set("pause", watchMainButton);
  set("nexttrack", watchNextButton);
  set("previoustrack", watchPrevButton);
  set("seekbackward", () => sendCommand("rewind"));
  set("seekforward", () => sendCommand("forward"));
}

function bindWatchListeners() {
  if (watchListenersBound) return;
  watchListenersBound = true;
  KaraokeSync.on("karaoke/current", (snap) => { watchCurrent = snap.val() || null; updateWatchDisplay(); });
  KaraokeSync.on("karaoke/queue", (snap) => { watchQueue = snap.val() || {}; updateWatchDisplay(); });
  KaraokeSync.on("karaoke/progress", (snap) => {
    const prevState = watchProgress && watchProgress.playerState;
    const incoming = snap.val() || null;
    // Justo después de un toque en el reloj, la TV puede reportar todavía el estado anterior
    if (incoming && watchProgress && Date.now() < watchOptimisticUntil) {
      incoming.playerState = watchProgress.playerState;
    }
    watchProgress = incoming;
    // el progreso llega cada segundo: solo se redibuja si cambió entre sonando y pausa
    if ((watchProgress && watchProgress.playerState) !== prevState) updateWatchDisplay();
  });
  KaraokeSync.on("karaoke/settings/tvScreen", (snap) => { watchTvScreen = snap.val() || ""; updateWatchDisplay(); });
}

function renderWatchButton() {
  const btn = document.getElementById("btn-reloj");
  if (!btn) return;
  btn.innerHTML = `${icon(watchControlOn ? "pause" : "play")}<span>Control desde el reloj: ${watchControlOn ? "ON" : "OFF"}</span>`;
}

// Se activa con un toque en el admin: los navegadores solo dejan sonar audio después de un toque
async function toggleWatchControl() {
  if (!("mediaSession" in navigator)) {
    alert("Este navegador no permite controlar el karaoke desde el reloj. Usa Chrome en Android.");
    return;
  }
  if (watchControlOn) {
    watchControlOn = false;
    try { watchAudioEl?.pause(); } catch (e) {}
    try { navigator.mediaSession.metadata = null; } catch (e) {}
    renderWatchButton();
    return;
  }
  if (!watchAudioEl) {
    watchAudioEl = new Audio(buildSilentWavUrl());
    watchAudioEl.loop = true;
    // Una pausa que no hicimos nosotros = otra app tomó el audio del celular
    watchAudioEl.addEventListener("pause", () => {
      if (watchSelfPausing) { watchSelfPausing = false; return; }
      if (watchControlOn) watchFocusLost = true;
    });
    watchAudioEl.volume = 1; // es silencio; si estuviera en 0 el celular no mostraría los controles
  }
  try {
    await watchAudioEl.play();
  } catch (e) {
    alert("No se pudo activar el control del reloj. Vuelve a tocar el botón.");
    return;
  }
  watchControlOn = true;
  watchFocusLost = false;
  bindWatchListeners();
  bindWatchHandlers();
  updateWatchDisplay();
  renderWatchButton();
}

window.toggleWatchControl = toggleWatchControl;
