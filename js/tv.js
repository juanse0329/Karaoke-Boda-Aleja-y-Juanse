let tvPlayer;

let tvWaitAudio = null;
let tvApplauseAudio = null;
let tvAudioUnlocked = false;
let tvAutoAssignInFlight = false;

function getTvWaitAudio() {
  if (!tvWaitAudio) {
    const src = (typeof AUDIO_PATHS !== "undefined" && AUDIO_PATHS.wait) || "audio/espera.mp3";
    tvWaitAudio = new Audio(src);
    tvWaitAudio.loop = true;
    tvWaitAudio.volume = 0.45;
  }
  return tvWaitAudio;
}

function getTvApplauseAudio() {
  if (!tvApplauseAudio) {
    const src = (typeof AUDIO_PATHS !== "undefined" && AUDIO_PATHS.applause) || "audio/aplausos.mp3";
    tvApplauseAudio = new Audio(src);
    tvApplauseAudio.volume = 0.85;
  }
  return tvApplauseAudio;
}

function syncTvWaitMusic(shouldPlay) {
  const audio = getTvWaitAudio();
  if (!shouldPlay || !tvUnlocked) {
    try { audio.pause(); } catch (e) {}
    return;
  }
  try {
    audio.play().catch(() => {});
  } catch (e) {}
}

function playTvApplause() {
  if (!tvUnlocked) return;
  const audio = getTvApplauseAudio();
  try {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } catch (e) {}
}

let tvUnlocked = false;
let isTransitioning = false;
let waitingForManualPlay = false;
let autoStartEnabled = false;
let pendingSong = null;
let currentSongMeta = null;
let progressInterval = null;
let lockHeartbeat = null;
const TV_CLIENT_ID = `tv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

function isLikelyPcDevice() {
  return !/Android|iPad|iPhone|iPod|Mobile/i.test(navigator.userAgent);
}

function claimTvLockIfPc() {
  if (!isLikelyPcDevice() || typeof db === "undefined") return Promise.resolve(true);
  const lockRef = db.ref("karaoke/tvLock");
  return lockRef.once("value").then((snap) => {
    const lock = snap.val();
    const expired = !lock || (Date.now() - (lock.ts || 0) > 25000);
    if (expired || lock.ownerId === TV_CLIENT_ID) {
      lockRef.set({ ownerId: TV_CLIENT_ID, ts: Date.now() }).catch(() => {});
      lockRef.onDisconnect?.().remove?.();
      clearInterval(lockHeartbeat);
      lockHeartbeat = setInterval(() => {
        lockRef.set({ ownerId: TV_CLIENT_ID, ts: Date.now() }).catch(() => {});
      }, 10000);
      return true;
    }
    document.getElementById("tv-lock-overlay")?.classList.remove("hidden");
    return false;
  }).catch(() => true);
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
    p.style.fontSize = `${14 + Math.random() * 20}px`;
    p.style.animationDuration = `${9 + Math.random() * 10}s`;
    p.style.animationDelay = `${Math.random() * 8}s`;
    container.appendChild(p);
  }
}

function ensureTvPlayer(onReadyCallback) {
  if (tvPlayer && typeof tvPlayer.loadVideoById === "function") {
    onReadyCallback?.();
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
      onReady: () => onReadyCallback?.(),
      onStateChange: (ev) => { if (ev.data === 0) handleSongEnded(); },
      onError: () => handleSongEnded()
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
    viewTv?.classList.add("tv-playing");
    document.body.classList.add("video-playing");
    document.getElementById("tv-watermark")?.classList.remove("hidden");
  } else {
    viewTv?.classList.remove("tv-playing");
    document.body.classList.remove("video-playing");
    if (screen === "idle") { document.getElementById("tv-idle")?.classList.remove("hidden"); syncTvWaitMusic(true); } else { syncTvWaitMusic(false); }
    if (screen === "congrats") { document.getElementById("tv-congrats")?.classList.remove("hidden"); playTvApplause(); }
    if (screen === "next") document.getElementById("tv-next-up")?.classList.remove("hidden");
  }
}

function startCurrentVideo(song) {
  currentSongMeta = song;
  pendingSong = song;
  waitingForManualPlay = false;
  showTvScreen("player");

  const localEl = document.getElementById("tv-local-video");
  const ytEl = document.getElementById("tv-player");

  if (song.source === "local" && song.localUrl) {
    ytEl?.classList.add("hidden");
    tvPlayer?.stopVideo?.();
    if (localEl) {
      localEl.classList.remove("hidden");
      localEl.src = song.localUrl;
      localEl.onended = handleSongEnded;
      localEl.play().catch(() => {});
    }
  } else {
    if (localEl) { localEl.pause(); localEl.classList.add("hidden"); }
    ytEl?.classList.remove("hidden");
    ensureTvPlayer(() => tvPlayer.loadVideoById(song.videoId));
  }
}

function showNextUpAndWait(song) {
  currentSongMeta = song;
  pendingSong = song;
  waitingForManualPlay = true;
  document.getElementById("tv-next-singer").innerText = song.singer;
  document.getElementById("tv-next-song-title").innerText = song.title;
  document.getElementById("tv-local-video")?.pause();
  tvPlayer?.stopVideo?.();
  showTvScreen("next");
}

function startTvProgressLoop() {
  clearInterval(progressInterval);
  progressInterval = setInterval(() => {
    const localEl = document.getElementById("tv-local-video");
    let currentTime = 0, duration = 0, state = -1;

    if (localEl && !localEl.classList.contains("hidden") && localEl.duration > 0) {
      currentTime = Math.floor(localEl.currentTime);
      duration = Math.floor(localEl.duration);
      state = localEl.paused ? 2 : 1;
    } else if (tvPlayer?.getCurrentTime) {
      duration = Math.floor(tvPlayer.getDuration() || 0);
      currentTime = Math.floor(tvPlayer.getCurrentTime() || 0);
      state = tvPlayer.getPlayerState?.() ?? -1;
    }

    if (duration > 0 && currentSongMeta) {
      db.ref("karaoke/progress").set({
        source: currentSongMeta.source || "youtube",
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
  claimTvLockIfPc().then((canControl) => {
    if (!canControl) return;
    document.getElementById("tv-lock-overlay")?.classList.add("hidden");
    startTvProgressLoop();
    ensureTvPlayer();
  });

  const btnStart = document.getElementById("btn-start-audio");
  if (btnStart && !btnStart.dataset.bound) {
    btnStart.dataset.bound = "true";
    btnStart.addEventListener("click", () => {
      tvUnlocked = true;
      tvAudioUnlocked = true;
      btnStart.classList.add("hidden");
      syncTvWaitMusic(true);
      ensureTvPlayer();
      db.ref("karaoke/current").once("value").then((snap) => {
        const cur = snap.val();
        if (cur) autoStartEnabled ? startCurrentVideo(cur) : showNextUpAndWait(cur);
        else showTvScreen("idle");
      }).catch(() => showTvScreen("idle"));
    });
  }

  db.ref("karaoke/settings/autoStart").on("value", (s) => { autoStartEnabled = s.val() === true; });
  db.ref("karaoke/settings/bgPreset").on("value", (s) => {
    const preset = s.val() || "default";
    document.body.classList.remove("bg-layer-soft", "bg-layer-warm", "bg-layer-off");
    if (preset === "soft") document.body.classList.add("bg-layer-soft");
    if (preset === "warm") document.body.classList.add("bg-layer-warm");
    if (preset === "off") document.body.classList.add("bg-layer-off");
  });

  db.ref("karaoke/queue").on("value", (snap) => {
    const raw = snap.val() || {};
    const entries = Object.entries(raw).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const items = entries.map(([, v]) => v);
    const qDiv = document.getElementById("tv-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((it, i) => `<div class="tv-queue-item"><strong>${i + 1}. ${it.singer}</strong><br>${it.title}</div>`).join("")
        : "<p style='opacity:0.65;'>La fila está vacía</p>";
    }

    if (entries.length > 0 && !isTransitioning && !tvAutoAssignInFlight) {
      tvAutoAssignInFlight = true;
      db.ref("karaoke/current").once("value").then((curSnap) => {
        if (!curSnap.val()) {
          const [firstKey, firstSong] = entries[0];
          db.ref("karaoke/current").set(firstSong).then(() => {
            db.ref("karaoke/queue/" + firstKey).remove().catch(() => {});
          }).catch(() => {});
        }
      }).finally(() => {
        tvAutoAssignInFlight = false;
      });
    }
  });

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tv-now-playing");
    if (!cur) {
      currentSongMeta = null;
      if (nowEl) nowEl.innerText = "Esperando canción...";
      db.ref("karaoke/progress").set(null).catch(() => {});
      if (!isTransitioning) showTvScreen("idle");
      return;
    }
    currentSongMeta = cur;
    if (nowEl) nowEl.innerHTML = `<strong>${cur.singer}</strong><br>${cur.title}`;
    if (tvUnlocked && !isTransitioning) {
      autoStartEnabled ? startCurrentVideo(cur) : showNextUpAndWait(cur);
    }
  });

  db.ref("karaoke/command").on("value", (snap) => {
    const cmd = snap.val();
    if (!cmd || !tvUnlocked) return;
    const localEl = document.getElementById("tv-local-video");
    const useLocal = currentSongMeta?.source === "local" && localEl && !localEl.classList.contains("hidden");

    if (cmd.action === "play") {
      if (waitingForManualPlay && pendingSong) startCurrentVideo(pendingSong);
      else if (useLocal) localEl.play().catch(() => {});
      else tvPlayer?.playVideo?.();
    }
    if (cmd.action === "pause") useLocal ? localEl.pause() : tvPlayer?.pauseVideo?.();
    if (cmd.action === "seek" && typeof cmd.value === "number") {
      if (useLocal) localEl.currentTime = cmd.value;
      else tvPlayer?.seekTo?.(cmd.value, true);
    }
    if (cmd.action === "volume") {
      if (localEl) localEl.volume = Number(cmd.value) / 100;
      tvPlayer?.setVolume?.(cmd.value);
    }
    if (cmd.action === "mute") {
      if (localEl) localEl.muted = Boolean(cmd.value);
      cmd.value ? tvPlayer?.mute?.() : tvPlayer?.unMute?.();
    }
    if (cmd.action === "stopNext") handleSongEnded();
    if (cmd.action === "idle") {
      isTransitioning = false;
      waitingForManualPlay = false;
      currentSongMeta = null;
      localEl?.pause();
      tvPlayer?.stopVideo?.();
      showTvScreen("idle");
    }
  });
}

function handleSongEnded() {
  if (isTransitioning) return;
  isTransitioning = true;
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
          db.ref("karaoke/current").set(null);
          showTvScreen("idle");
          return;
        }
        const [nextKey, nextSong] = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0))[0];
        db.ref("karaoke/queue/" + nextKey).remove();
        db.ref("karaoke/current").set(nextSong);
        isTransitioning = false;
        autoStartEnabled ? startCurrentVideo(nextSong) : showNextUpAndWait(nextSong);
      });
    }, 4500);
  });
}
