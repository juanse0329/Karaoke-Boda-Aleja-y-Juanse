let tvPlayer;
let tvUnlocked = false;
let isTransitioning = false;
let waitingForManualPlay = false;
let autoStartEnabled = false;
let pendingSong = null;
let currentSongMeta = null;
let progressInterval = null;

// Audios exclusivos de TV (PC)
let tvWaitAudio = null;
let tvApplauseAudio = null;
let waitAudioEnabled = true;      // Activado por defecto
let applauseAudioEnabled = true;  // Activado por defecto
let tvAudioVolume = 0.6;
let lastApplauseCmdTs = 0;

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

function stopTvVideoImmediately() {
  try { tvPlayer?.pauseVideo?.(); } catch (e) {}
  try { tvPlayer?.stopVideo?.(); } catch (e) {}
}

// Persistencia de videos/canales problemáticos (bloqueo automático tras fallo)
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
        if (ev.data === 1) {
          syncTvWaitMusic(false);
        }
        if (ev.data === 0) {
          handleSongEnded();
        }
      },
      onError: () => {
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
      syncTvWaitMusic(true); // Música de espera también suena en el llamado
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
  if (!song || !song.videoId) return;
  currentSongMeta = song;
  pendingSong = song;
  waitingForManualPlay = false;
  showTvScreen("player");
  ensureTvPlayer(() => {
    tvPlayer.loadVideoById(song.videoId);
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
  if (typeof db === "undefined") return;
  db.ref("karaoke/queue").once("value").then((snap) => {
    const data = snap.val();
    if (!data) {
      db.ref("karaoke/current").set(null);
      stopTvVideoImmediately();
      showTvScreen("idle");
      return;
    }
    const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const [firstKey, nextSong] = entries[0];
    db.ref("karaoke/current").set(nextSong);
    db.ref("karaoke/queue/" + firstKey).remove();
    if (autoPlayIfReady || autoStartEnabled) {
      startCurrentVideo(nextSong);
    } else {
      showNextUpAndWait(nextSong);
    }
  }).catch(() => {});
}

function startTvProgressLoop() {
  clearInterval(progressInterval);
  progressInterval = setInterval(() => {
    if (!tvPlayer || typeof tvPlayer.getCurrentTime !== "function" || !currentSongMeta) return;
    const duration = Math.floor(tvPlayer.getDuration() || 0);
    const currentTime = Math.floor(tvPlayer.getCurrentTime() || 0);
    const state = typeof tvPlayer.getPlayerState === "function" ? tvPlayer.getPlayerState() : -1;
    if (duration > 0) {
      db.ref("karaoke/progress").set({
        videoId: currentSongMeta.videoId || "",
        title: currentSongMeta.title || "",
        singer: currentSongMeta.singer || "",
        currentTime,
        duration,
        playerState: state,
        ts: Date.now()
      }).catch(() => {});
    }
  }, 1000);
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
      db.ref("karaoke/current").once("value").then((snap) => {
        const cur = snap.val();
        if (cur) {
          if (autoStartEnabled) startCurrentVideo(cur);
          else showNextUpAndWait(cur);
        } else {
          tvPrepareNext(false);
        }
      }).catch(() => showTvScreen("idle"));
    });
  }

  // Controles remotos de audio desde Admin (solo suenan en TV)
  db.ref("karaoke/settings/waitAudio").on("value", (snap) => {
    waitAudioEnabled = snap.val() !== false;
    const isIdle = !document.getElementById("tv-idle")?.classList.contains("hidden");
    const isNext = !document.getElementById("tv-next-up")?.classList.contains("hidden");
    syncTvWaitMusic(isIdle || isNext);
  });

  db.ref("karaoke/settings/applauseAudio").on("value", (snap) => {
    applauseAudioEnabled = snap.val() !== false;
  });

  db.ref("karaoke/settings/audioVolume").on("value", (snap) => {
    const val = snap.val();
    tvAudioVolume = val !== null ? Math.max(0, Math.min(1, Number(val) / 100)) : 0.6;
    ensureTvAudios();
    tvWaitAudio.volume = tvAudioVolume;
    tvApplauseAudio.volume = Math.min(1, tvAudioVolume + 0.25);
  });

  db.ref("karaoke/audioCommand").on("value", (snap) => {
    const cmd = snap.val();
    if (!cmd || !tvUnlocked) return;
    if (cmd.ts && cmd.ts <= lastApplauseCmdTs) return;
    if (cmd.action === "applause") {
      lastApplauseCmdTs = cmd.ts || Date.now();
      playTvApplause();
    }
  });

  db.ref("karaoke/settings/autoStart").on("value", (s) => { autoStartEnabled = s.val() === true; });

  db.ref("karaoke/queue").on("value", (snap) => {
    const items = Object.values(snap.val() || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
    const qDiv = document.getElementById("tv-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((it, i) => `<div class="tv-queue-item"><strong>${i + 1}. ${it.singer}</strong><br>${it.title}</div>`).join("")
        : "<p style='opacity:0.65;'>La fila está vacía</p>";
    }

    if (tvUnlocked && !isTransitioning && !waitingForManualPlay && items.length > 0) {
      db.ref("karaoke/current").once("value").then((curSnap) => {
        if (!curSnap.val()) tvPrepareNext(false);
      });
    }
  });

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tv-now-playing");
    if (!cur) {
      currentSongMeta = null;
      pendingSong = null;
      waitingForManualPlay = false;
      if (nowEl) nowEl.innerText = "Esperando canción...";
      db.ref("karaoke/progress").set(null).catch(() => {});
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

  db.ref("karaoke/command").on("value", (snap) => {
    const cmd = snap.val();
    if (!cmd || !tvUnlocked) return;
    if (cmd.action === "play") {
      syncTvWaitMusic(false);
      if (waitingForManualPlay && pendingSong) {
        startCurrentVideo(pendingSong);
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
    if (cmd.action === "pause") tvPlayer?.pauseVideo?.();
    if (cmd.action === "seek" && typeof cmd.value === "number") tvPlayer?.seekTo?.(cmd.value, true);
    if (cmd.action === "rewind" && tvPlayer?.seekTo) tvPlayer.seekTo(Math.max(0, (tvPlayer.getCurrentTime?.() || 0) - 10), true);
    if (cmd.action === "forward" && tvPlayer?.seekTo) tvPlayer.seekTo((tvPlayer.getCurrentTime?.() || 0) + 10, true);
    if (cmd.action === "volume") tvPlayer?.setVolume?.(cmd.value);
    if (cmd.action === "mute") cmd.value ? tvPlayer?.mute?.() : tvPlayer?.unMute?.();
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
  db.ref("karaoke/progress").set(null).catch(() => {});

  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    if (cur) db.ref("karaoke/history").push(cur);
    document.getElementById("tv-congrats-name").innerText = cur ? `¡Un fuerte aplauso para ${cur.singer}!` : "¡Un fuerte aplauso!";
    showTvScreen("congrats");

    setTimeout(() => {
      db.ref("karaoke/queue").once("value").then((qSnap) => {
        const data = qSnap.val();
        if (!data) {
          isTransitioning = false;
          currentSongMeta = null;
          pendingSong = null;
          waitingForManualPlay = false;
          db.ref("karaoke/current").set(null);
          showTvScreen("idle");
          return;
        }
        const [nextKey, nextSong] = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0))[0];
        db.ref("karaoke/queue/" + nextKey).remove();
        db.ref("karaoke/current").set(nextSong);
        isTransitioning = false;
        if (autoStartEnabled) startCurrentVideo(nextSong);
        else showNextUpAndWait(nextSong);
      });
    }, 4500);
  });
}
