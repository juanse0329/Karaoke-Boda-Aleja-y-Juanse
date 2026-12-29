let tvPlayer;
let tvCcOffFor = null; // video al que ya se le apagaron los subtítulos (una vez por video)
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
let tvListenersBound = false;
let lastHandledCurrentKey = "";

function songKey(song) {
  if (!song) return "";
  return `${song.createdAt || ""}|${song.videoId || song.file || song.localUrl || ""}|${song.singer || ""}`;
}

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

function initTvParticles() {
  const container = document.getElementById("tv-particles");
  if (!container || container.childElementCount > 0) return;
  const symbols = ["♪", "♫", "✦", "•", "✧"];
  for (let i = 0; i < 24; i++) {
    const p = document.createElement("span");
    p.className = "tv-particle";
    p.textContent = symbols[Math.floor(Math.random() * symbols.length)];
    p.style.left = `${Math.random() * 100}%`;
    p.style.fontSize = `${(1.8 + Math.random() * 2.6).toFixed(2)}vw`;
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
    playerVars: { autoplay: 1, controls: 1, rel: 0, cc_load_policy: 0, playsinline: 1, origin: window.location.origin },
    events: {
      onReady: () => {
        if (typeof onReadyCallback === "function") onReadyCallback();
      },
      onStateChange: (ev) => {
        if (activeSourceType !== "youtube") return;
        if (ev.data === 1) {
          syncTvWaitMusic(false);
          // subtítulos apagados por defecto (se pueden activar con el botón CC del reproductor)
          try {
            const vid = tvPlayer.getVideoData && tvPlayer.getVideoData().video_id;
            if (vid && vid !== tvCcOffFor) {
              tvCcOffFor = vid;
              tvPlayer.unloadModule("captions");
              tvPlayer.unloadModule("cc");
            }
          } catch (e) {}
        }
        if (ev.data === 1 || ev.data === 2) pushTvProgressNow();
        if (ev.data === 0) handleSongEnded();
      },
      onError: (ev) => {
        if (activeSourceType !== "youtube") return;
        const st = KaraokeSync.getStatus ? KaraokeSync.getStatus() : {};
        if (st.wanOnline === false) {
          waitingForManualPlay = true;
          const nowEl = document.getElementById("tv-now-playing");
          if (nowEl && currentSongMeta) {
            nowEl.innerHTML = `<strong>${escapeHtml(currentSongMeta.singer || "Invitado")}</strong><br>${escapeHtml(currentSongMeta.title)} <span style="opacity:0.75;">(Sin conexión para YouTube)</span>`;
          }
          return;
        }
        // 101/150: el dueño no permite reproducir fuera de YouTube -> se bloquea video y canal.
        // 100: el video ya no existe o es privado -> solo ese video.
        // 2/5: errores momentáneos del reproductor -> no se bloquea nada.
        const code = Number(ev && ev.data);
        if (currentSongMeta && typeof window.karaokeBlockVideoAndUploader === "function") {
          if (code === 101 || code === 150) {
            window.karaokeBlockVideoAndUploader(currentSongMeta.videoId, currentSongMeta.channelTitle);
          } else if (code === 100) {
            window.karaokeBlockVideoAndUploader(currentSongMeta.videoId, "");
          }
        }
        handleSongEnded();
      }
    }
  });
}

// Publica en qué pantalla está la TV (idle, next, player, congrats) para que el admin
// (y el control desde el reloj) sepan si están llamando a alguien o si ya está sonando
let lastPublishedTvScreen = "";
function publishTvScreen(screen) {
  if (!screen || screen === lastPublishedTvScreen) return;
  lastPublishedTvScreen = screen;
  try { KaraokeSync.setSetting("tvScreen", screen); } catch (e) {}
}

function showTvScreen(screen) {
  publishTvScreen(screen);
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
  showTvScreen("player");

  if (isLocalSong(song)) {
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
      vid.onplay = () => { syncTvWaitMusic(false); pushTvProgressNow(); };
      vid.onpause = () => pushTvProgressNow();
      vid.onseeked = () => pushTvProgressNow();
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
  lastHandledCurrentKey = songKey(nextSong);
  KaraokeSync.setCurrent(nextSong);
  KaraokeSync.removeQueueItem(firstKey);
  if (autoPlayIfReady || autoStartEnabled) {
    startCurrentVideo(nextSong);
  } else {
    showNextUpAndWait(nextSong);
  }
}

function buildTvProgress() {
  if (!currentSongMeta) return null;
  const base = {
    videoId: currentSongMeta.videoId || "",
    title: currentSongMeta.title || "",
    singer: currentSongMeta.singer || ""
  };
  if (activeSourceType === "local") {
    const vid = getLocalVideoEl();
    if (!vid || !vid.duration || isNaN(vid.duration)) return null;
    return {
      ...base,
      currentTime: Math.round((vid.currentTime || 0) * 100) / 100,
      duration: Math.floor(vid.duration || 0),
      playerState: vid.paused ? 2 : 1,
      ts: Date.now()
    };
  }
  if (!tvPlayer || typeof tvPlayer.getCurrentTime !== "function") return null;
  const duration = Math.floor(tvPlayer.getDuration() || 0);
  if (duration <= 0) return null;
  return {
    ...base,
    currentTime: Math.round((tvPlayer.getCurrentTime() || 0) * 100) / 100,
    duration,
    playerState: typeof tvPlayer.getPlayerState === "function" ? tvPlayer.getPlayerState() : -1,
    ts: Date.now()
  };
}

// Publica el progreso de inmediato (play, pausa, salto de tiempo) para que el teleprompter no espere al ciclo normal
function pushTvProgressNow() {
  const prog = buildTvProgress();
  if (prog) KaraokeSync.setProgress(prog, { force: true });
}

function startTvProgressLoop() {
  clearInterval(progressInterval);
  progressInterval = setInterval(() => {
    const prog = buildTvProgress();
    if (prog) KaraokeSync.setProgress(prog);
  }, 1000);
}

// Celulares y tablets: el audio de la TV siempre se activa a mano, aunque el navegador lo permita
function isMobileOrTabletDevice() {
  if (navigator.userAgentData && navigator.userAgentData.mobile) return true;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  // iPad moderno se presenta como Mac, pero tiene pantalla táctil
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}

function tryAutoUnlockTv(btnStart) {
  const showButton = () => { btnStart.style.visibility = ""; };
  if (isMobileOrTabletDevice()) { showButton(); return; }
  let probe;
  try {
    probe = new Audio(typeof buildSilentWavUrl === "function" ? buildSilentWavUrl(1) : "");
  } catch (e) { showButton(); return; }
  const played = probe.play();
  if (!played || typeof played.then !== "function") { showButton(); return; }
  played.then(() => {
    probe.pause();
    if (!tvUnlocked) btnStart.click();
  }).catch(showButton);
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
        lastHandledCurrentKey = songKey(currentSongMeta);
        if (autoStartEnabled) startCurrentVideo(currentSongMeta);
        else showNextUpAndWait(currentSongMeta);
      } else {
        tvPrepareNext(false);
      }
    });

    // En el PC el lanzador .exe abre Chrome con permiso para sonar sin un toque previo.
    // Se prueba con un audio en silencio: si suena, se activa solo y el botón nunca aparece.
    btnStart.style.visibility = "hidden";
    tryAutoUnlockTv(btnStart);
  }

  // Los listeners se registran una sola vez, aunque se cambie de vista varias veces
  if (tvListenersBound) return;
  tvListenersBound = true;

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
        ? items.slice(0, 6).map((it, i) => `<div class="tv-queue-item"><strong>${i + 1}. ${escapeHtml(it.singer)}</strong><br>${escapeHtml(it.title)}</div>`).join("")
        : emptyQueueHtml();
    }

    if (tvUnlocked && !isTransitioning && !waitingForManualPlay && !currentSongMeta && entries.length > 0) {
      tvPrepareNext(false);
    }
  });

  KaraokeSync.on("karaoke/current", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tv-now-playing");
    if (!cur) {
      lastHandledCurrentKey = "";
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
    if (nowEl) nowEl.innerHTML = `<strong>${escapeHtml(cur.singer)}</strong><br>${escapeHtml(cur.title)}`;
    if (tvUnlocked && !isTransitioning) {
      // El eco de Firebase de una canción ya atendida no debe reiniciar ni detener el video
      const key = songKey(cur);
      if (key === lastHandledCurrentKey) return;
      lastHandledCurrentKey = key;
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
        showTvScreen("player");
        ensureTvPlayer(() => {
          if (typeof tvPlayer.playVideo === "function") tvPlayer.playVideo();
          else tvPlayer.loadVideoById(pendingSong.videoId);
        });
      } else {
        tvPrepareNext(true);
      }
    }
    // Play/pausa desde el reloj: la TV decide según su estado real (el admin puede ir un segundo atrasado)
    if (cmd.action === "toggle") {
      syncTvWaitMusic(false);
      if (waitingForManualPlay && pendingSong) {
        startCurrentVideo(pendingSong);
      } else if (activeSourceType === "local" && localVid && localVid.src) {
        if (localVid.paused) localVid.play().catch(() => {});
        else localVid.pause();
      } else if (tvPlayer && typeof tvPlayer.getPlayerState === "function") {
        const st = tvPlayer.getPlayerState();
        if (st === 1 || st === 3) tvPlayer.pauseVideo();
        else tvPlayer.playVideo();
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
    if (cmd.action === "applause") {
      playTvApplause();
    }
    if (cmd.action === "idle") {
      lastHandledCurrentKey = "";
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
      lastHandledCurrentKey = "";
      currentSongMeta = null;
      pendingSong = null;
      waitingForManualPlay = false;
      KaraokeSync.setCurrent(null);
      showTvScreen("idle");
      return;
    }
    const [nextKey, nextSong] = entries[0];
    lastHandledCurrentKey = songKey(nextSong);
    KaraokeSync.removeQueueItem(nextKey);
    KaraokeSync.setCurrent(nextSong);
    isTransitioning = false;
    if (autoStartEnabled) startCurrentVideo(nextSong);
    else showNextUpAndWait(nextSong);
  }, 4500);
}