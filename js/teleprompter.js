// Teleprompter en modo espejo puro de TV: sin YT.Player propio ni salida de audio.
let tpInitialized = false;
let tpLastSong = null;
let tpLastProgress = null;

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
    viewTp?.classList.add("tp-playing", "tp-fullscreen-video");
    document.body.classList.add("video-playing");
    document.getElementById("tp-live")?.classList.remove("hidden");
    document.getElementById("tp-watermark")?.classList.remove("hidden");
  } else {
    viewTp?.classList.remove("tp-playing", "tp-fullscreen-video");
    document.body.classList.remove("video-playing");
    if (screen === "idle") document.getElementById("tp-idle")?.classList.remove("hidden");
    if (screen === "congrats") document.getElementById("tp-congrats")?.classList.remove("hidden");
    if (screen === "next") document.getElementById("tp-next-up")?.classList.remove("hidden");
  }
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
      statusEl.innerText = prog.playerState === 2 ? "En pausa en TV" : "En vivo en TV (sin audio)";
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

    showTpScreen("live");
    return;
  }

  const nextSinger = document.getElementById("tp-next-singer");
  const nextTitle = document.getElementById("tp-next-song-title");
  if (nextSinger) nextSinger.innerText = cur.singer || "Siguiente cantante";
  if (nextTitle) nextTitle.innerText = cur.title || "";
  showTpScreen("next");
}

function initTeleprompter() {
  // El botón de la vista solo activa pantalla completa / wake lock, nunca audio ni YouTube
  const btnStart = document.getElementById("btn-tp-start-audio");
  if (btnStart && !btnStart.dataset.bound) {
    btnStart.dataset.bound = "true";
    btnStart.textContent = "⛶ Activar espejo en pantalla completa";
    btnStart.addEventListener("click", () => {
      if (typeof enterFullscreen === "function") enterFullscreen();
      renderTpMirror();
    });
  }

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
        : "<p style='opacity:0.65;'>La fila está vacía</p>";
    }
  });

  KaraokeSync.on("karaoke/current", (snap) => {
    tpLastSong = snap.val();
    renderTpMirror();
  });

  KaraokeSync.on("karaoke/progress", (snap) => {
    tpLastProgress = snap.val();
    renderTpMirror();
  });

  setInterval(() => {
    if (tpLastSong && tpLastProgress && tpLastProgress.playerState === 1) {
      renderTpMirror();
    }
  }, 1000);
}
