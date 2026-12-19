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