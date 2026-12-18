let tvPlayer;
let tvUnlocked = false;
let isTransitioning = false;
let waitingForManualPlay = false;
let autoStartEnabled = false; // Por defecto: espera a que le den Play
let pendingVideoId = null;
let currentSongMeta = null;
let progressInterval = null;
let ytApiReady = false;
let ytInitScheduled = false;
let lastSyncedSecond = null;

function normalizeChannel(ch) {
  return String(ch || "").trim().toLowerCase();
}

function recordBlockedSongOnTv(songObj) {
  const vid = (songObj && songObj.videoId) || pendingVideoId || "";
  const channel = (songObj && (songObj.channelTitle || songObj.channel)) || "";

  if (typeof window.karaokeBlockVideoAndUploader === "function") {
    window.karaokeBlockVideoAndUploader(vid, channel);
  }

  if (typeof db !== "undefined") {
    try {
      if (vid) {
        const vKey = String(vid).trim().replace(/[.#$\[\]/]/g, "_");
        db.ref("karaoke/blockedVideos/" + vKey).set({
          videoId: String(vid).trim(),
          channelTitle: channel,
          blockedAt: Date.now()
        }).catch(() => {});
      }
      const normCh = normalizeChannel(channel);
      if (normCh) {
        const cKey = encodeURIComponent(normCh).replace(/\./g, "%2E");
        db.ref("karaoke/blockedChannels/" + cKey).set({
          channelTitle: channel,
          normalizedChannel: normCh,
          blockedAt: Date.now()
        }).catch(() => {});
      }
    } catch (e) {}
  }
}

function initTvParticles() {
  const container = document.getElementById("tv-particles");
  if (!container || container.childElementCount > 0) return;

  const symbols = ["♪", "♫", "✦", "•", "✧"];
  const total = 24;

  for (let i = 0; i < total; i++) {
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
    if (!ytInitScheduled) {
      ytInitScheduled = true;
      setTimeout(() => {
        ytInitScheduled = false;
        ensureTvPlayer(onReadyCallback);
      }, 400);
    }
    return;
  }

  const host = document.getElementById("tv-player-container");
  if (!host) return;

  if (!document.getElementById("tv-player")) {
    const div = document.createElement("div");
    div.id = "tv-player";
    host.insertBefore(div, host.firstChild);
  }

  tvPlayer = new YT.Player("tv-player", {
    height: "100%",
    width: "100%",
    playerVars: {
      autoplay: 1,
      controls: 1,
      rel: 0,
      playsinline: 1,
      origin: window.location.origin
    },
    events: {
      onReady: () => {
        ytApiReady = true;
        if (typeof onReadyCallback === "function") onReadyCallback();
      },
      onStateChange: (event) => {
        if (event.data === 0) handleSongEnded();
      },
      onError: (event) => {
        handleYouTubeEmbedError(event && event.data);
      }
    }
  });
}

function syncPlaybackPositionFromFirebase(videoId) {
  if (typeof db === "undefined" || !videoId) return;
  db.ref("karaoke/progress").once("value").then((snap) => {
    const prog = snap.val();
    if (!prog || typeof prog.currentTime !== "number" || prog.currentTime <= 0) return;

    const elapsedSec = prog.ts ? Math.max(0, (Date.now() - prog.ts) / 1000) : 0;
    const targetSec = Math.floor(prog.currentTime + elapsedSec);
    if (targetSec <= 1) return;

    lastSyncedSecond = targetSec;
    ensureTvPlayer(() => {
      try {
        if (typeof tvPlayer.loadVideoById === "function") {
          tvPlayer.loadVideoById({ videoId, startSeconds: targetSec });
        }
        if (typeof tvPlayer.seekTo === "function") {
          setTimeout(() => {
            try { tvPlayer.seekTo(targetSec, true); } catch (e) {}
          }, 500);
        }
      } catch (e) {}
    });
  }).catch(() => {});
}

function startTvProgressLoop() {
  if (progressInterval) clearInterval(progressInterval);
  progressInterval = setInterval(() => {
    if (typeof db === "undefined" || !tvPlayer || typeof tvPlayer.getCurrentTime !== "function" || typeof tvPlayer.getDuration !== "function") {
      return;
    }
    try {
      const state = typeof tvPlayer.getPlayerState === "function" ? tvPlayer.getPlayerState() : -1;
      const duration = Math.floor(tvPlayer.getDuration() || 0);
      const currentTime = Math.floor(tvPlayer.getCurrentTime() || 0);
      if (duration > 0 && (state === 1 || state === 2 || state === 3)) {
        db.ref("karaoke/progress").set({
          videoId: pendingVideoId || (currentSongMeta && currentSongMeta.videoId) || "",
          currentTime,
          duration,
          playerState: state,
          ts: Date.now()
        });
      }
    } catch (e) {}
  }, 1000);
}

function clearTvProgress() {
  lastSyncedSecond = null;
  if (typeof db !== "undefined") {
    db.ref("karaoke/progress").set(null).catch(() => {});
  }
}

function initTV() {
  initTvParticles();
  startTvProgressLoop();
  ensureTvPlayer();

  const btnStart = document.getElementById("btn-start-audio");
  if (btnStart && !btnStart.dataset.bound) {
    btnStart.dataset.bound = "true";
    btnStart.addEventListener("click", () => {
      tvUnlocked = true;
      btnStart.classList.add("hidden");
      ensureTvPlayer();

      try {
        db.ref("karaoke/current").once("value").then((snap) => {
          const cur = snap.val();
          if (cur) {
            currentSongMeta = cur;
            pendingVideoId = cur.videoId;
            if (autoStartEnabled) {
              startCurrentVideo(cur, { syncProgress: true });
            } else {
              // Si ya hay progreso activo en Firebase, muestra el reproductor sincronizado
              db.ref("karaoke/progress").once("value").then((pSnap) => {
                const prog = pSnap.val();
                if (prog && prog.videoId === cur.videoId && typeof prog.currentTime === "number" && prog.currentTime > 0) {
                  waitingForManualPlay = false;
                  db.ref("karaoke/status/waitingForPlay").set(false);
                  showTvScreen("player");
                  syncPlaybackPositionFromFirebase(cur.videoId);
                } else {
                  showNextUpAndWait(cur);
                }
              }).catch(() => showNextUpAndWait(cur));
            }
          } else {
            tvPrepareNext();
          }
        }).catch(() => {
          showTvScreen("idle");
        });
      } catch (e) {
        console.warn("Firebase no disponible:", e);
      }
    });
  }

  if (typeof db === "undefined") return;

  db.ref("karaoke/settings/autoStart").on("value", (snap) => {
    autoStartEnabled = snap.val() === true;
  });

  db.ref("karaoke/queue").on("value", (snap) => {
    const data = snap.val() || {};
    const items = Object.values(data).sort((a, b) => (a.order || 0) - (b.order || 0));
    const qDiv = document.getElementById("tv-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((item, i) => `
            <div class="tv-queue-item">
              <strong>${i + 1}. ${item.singer}</strong><br>
              <span style="opacity:0.85;">${item.title}</span>
            </div>`).join("")
        : "<p style='opacity:0.65; font-size:0.85rem;'>La fila está vacía</p>";
    }

    if (tvUnlocked && !isTransitioning && !waitingForManualPlay && items.length > 0) {
      db.ref("karaoke/current").once("value").then((curSnap) => {
        if (!curSnap.val()) tvPrepareNext();
      });
    }
  });

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tv-now-playing");
    if (!cur) {
      currentSongMeta = null;
      if (nowEl) nowEl.innerText = "Esperando canción...";
      waitingForManualPlay = false;
      pendingVideoId = null;
      clearTvProgress();
      db.ref("karaoke/status/waitingForPlay").set(false);
      if (!isTransitioning) {
        showTvScreen("idle");
        if (tvPlayer && tvPlayer.stopVideo) tvPlayer.stopVideo();
      }
      return;
    }

    currentSongMeta = cur;
    if (nowEl) nowEl.innerHTML = `<strong>${cur.singer}</strong><br>${cur.title}`;
    if (tvUnlocked && !isTransitioning) {
      if (autoStartEnabled) {
        startCurrentVideo(cur, { syncProgress: true });
      } else {
        showNextUpAndWait(cur);
      }
    }
  });

  db.ref("karaoke/command").on("value", (snap) => {
    const cmd = snap.val();
    if (!cmd || !tvUnlocked) return;

    if (cmd.action === "play") {
      if (waitingForManualPlay && pendingVideoId) {
        const vidToPlay = pendingVideoId;
        waitingForManualPlay = false;
        db.ref("karaoke/status/waitingForPlay").set(false);
        showTvScreen("player");
        ensureTvPlayer(() => {
          if (tvPlayer && tvPlayer.loadVideoById) {
            tvPlayer.loadVideoById(vidToPlay);
          }
        });
      } else if (pendingVideoId) {
        showTvScreen("player");
        ensureTvPlayer(() => {
          if (tvPlayer && typeof tvPlayer.playVideo === "function") {
            tvPlayer.playVideo();
          } else if (tvPlayer && typeof tvPlayer.loadVideoById === "function") {
            tvPlayer.loadVideoById(pendingVideoId);
          }
        });
      }
    }
    if (cmd.action === "pause" && tvPlayer && tvPlayer.pauseVideo) tvPlayer.pauseVideo();
    if (cmd.action === "seek" && tvPlayer && tvPlayer.seekTo && typeof cmd.value === "number") {
      tvPlayer.seekTo(cmd.value, true);
    }
    if (cmd.action === "rewind" && tvPlayer && tvPlayer.seekTo) tvPlayer.seekTo(Math.max(0, tvPlayer.getCurrentTime() - 10), true);
    if (cmd.action === "forward" && tvPlayer && tvPlayer.seekTo) tvPlayer.seekTo(tvPlayer.getCurrentTime() + 10, true);
    if (cmd.action === "volume" && tvPlayer && tvPlayer.setVolume) tvPlayer.setVolume(cmd.value);
    if (cmd.action === "mute" && tvPlayer) cmd.value ? tvPlayer.mute() : tvPlayer.unMute();
    if (cmd.action === "stopNext") {
      if (tvPlayer && tvPlayer.stopVideo) tvPlayer.stopVideo();
      clearTvProgress();
      advanceToNextSingerTurn(true);
    }
    if (cmd.action === "idle") {
      isTransitioning = false;
      waitingForManualPlay = false;
      pendingVideoId = null;
      currentSongMeta = null;
      clearTvProgress();
      db.ref("karaoke/status/waitingForPlay").set(false);
      if (tvPlayer && tvPlayer.stopVideo) tvPlayer.stopVideo();
      showTvScreen("idle");
    }
  });
}

function startCurrentVideo(song, opts = {}) {
  currentSongMeta = song;
  waitingForManualPlay = false;
  pendingVideoId = song.videoId;
  db.ref("karaoke/status/waitingForPlay").set(false);
  showTvScreen("player");

  if (opts.syncProgress && typeof db !== "undefined") {
    db.ref("karaoke/progress").once("value").then((snap) => {
      const prog = snap.val();
      if (prog && prog.videoId === song.videoId && typeof prog.currentTime === "number" && prog.currentTime > 1) {
        const elapsedSec = prog.ts ? Math.max(0, (Date.now() - prog.ts) / 1000) : 0;
        const startSec = Math.floor(prog.currentTime + elapsedSec);
        ensureTvPlayer(() => {
          if (tvPlayer && tvPlayer.loadVideoById) {
            tvPlayer.loadVideoById({ videoId: song.videoId, startSeconds: startSec });
          }
        });
        return;
      }
      ensureTvPlayer(() => {
        if (tvPlayer && tvPlayer.loadVideoById) {
          tvPlayer.loadVideoById(song.videoId);
        }
      });
    }).catch(() => {
      ensureTvPlayer(() => {
        if (tvPlayer && tvPlayer.loadVideoById) {
          tvPlayer.loadVideoById(song.videoId);
        }
      });
    });
    return;
  }

  ensureTvPlayer(() => {
    if (tvPlayer && tvPlayer.loadVideoById) {
      tvPlayer.loadVideoById(song.videoId);
    }
  });
}

function showNextUpAndWait(song) {
  currentSongMeta = song;
  waitingForManualPlay = true;
  pendingVideoId = song.videoId;
  const singerEl = document.getElementById("tv-next-singer");
  const titleEl = document.getElementById("tv-next-song-title");
  if (singerEl) singerEl.innerText = song.singer;
  if (titleEl) titleEl.innerText = song.title;
  db.ref("karaoke/status/waitingForPlay").set(true);
  if (tvPlayer && tvPlayer.stopVideo) tvPlayer.stopVideo();
  showTvScreen("next");
}

function showTvScreen(screen) {
  const viewTv = document.getElementById("view-tv");
  document.getElementById("tv-idle")?.classList.add("hidden");
  document.getElementById("tv-congrats")?.classList.add("hidden");
  document.getElementById("tv-next-up")?.classList.add("hidden");
  document.getElementById("tv-watermark")?.classList.add("hidden");

  if (screen === "player") {
    viewTv?.classList.add("tv-fullscreen-video");
    document.getElementById("tv-watermark")?.classList.remove("hidden");
  } else {
    viewTv?.classList.remove("tv-fullscreen-video");
    if (screen === "idle") document.getElementById("tv-idle")?.classList.remove("hidden");
    if (screen === "congrats") document.getElementById("tv-congrats")?.classList.remove("hidden");
    if (screen === "next") document.getElementById("tv-next-up")?.classList.remove("hidden");
  }
}

function onYouTubeIframeAPIReady() {
  ytApiReady = true;
  if (typeof APP_MODE !== "undefined" && APP_MODE !== "tv") return;
  ensureTvPlayer(() => {
    if (tvUnlocked && !isTransitioning && !waitingForManualPlay && pendingVideoId && tvPlayer.loadVideoById) {
      showTvScreen("player");
      tvPlayer.loadVideoById(pendingVideoId);
    }
  });
}

function handleYouTubeEmbedError(code) {
  if (isTransitioning) return;
  isTransitioning = true;
  clearTvProgress();

  const vid = pendingVideoId;
  recordBlockedSongOnTv(currentSongMeta);

  const nowEl = document.getElementById("tv-now-playing");
  if (nowEl && vid) {
    nowEl.innerHTML = `Video y canal bloqueados por restricción de reproducción (código ${code || "error"}). <a href="https://www.youtube.com/watch?v=${vid}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline;">Abrir en YouTube</a> — pasando al siguiente...`;
  }

  setTimeout(() => {
    isTransitioning = false;
    advanceToNextSingerTurn(false);
  }, 3000);
}

function advanceToNextSingerTurn(showTurnScreen) {
  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    db.ref("karaoke/queue").once("value").then((qSnap) => {
      const data = qSnap.val();
      if (!data) {
        if (cur) db.ref("karaoke/history").push(cur);
        currentSongMeta = null;
        waitingForManualPlay = false;
        pendingVideoId = null;
        db.ref("karaoke/status/waitingForPlay").set(false);
        db.ref("karaoke/current").set(null);
        showTvScreen("idle");
        return;
      }

      const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
      const [nextKey, nextSong] = entries[0];

      if (cur) db.ref("karaoke/history").push(cur);
      db.ref("karaoke/queue/" + nextKey).remove();
      db.ref("karaoke/current").set(nextSong);

      if (showTurnScreen || !autoStartEnabled) {
        showNextUpAndWait(nextSong);
      } else {
        const singerEl = document.getElementById("tv-next-singer");
        const titleEl = document.getElementById("tv-next-song-title");
        if (singerEl) singerEl.innerText = nextSong.singer;
        if (titleEl) titleEl.innerText = nextSong.title;
        showTvScreen("next");
        setTimeout(() => {
          startCurrentVideo(nextSong);
        }, 4000);
      }
    });
  });
}

function handleSongEnded() {
  if (isTransitioning) return;
  isTransitioning = true;
  clearTvProgress();

  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    const congratsEl = document.getElementById("tv-congrats-name");
    if (congratsEl) {
      congratsEl.innerText = cur
        ? `¡Un fuerte aplauso para ${cur.singer}!`
        : "¡Un fuerte aplauso!";
    }
    showTvScreen("congrats");

    setTimeout(() => {
      db.ref("karaoke/queue").once("value").then((qSnap) => {
        const data = qSnap.val();
        if (!data) {
          isTransitioning = false;
          currentSongMeta = null;
          waitingForManualPlay = false;
          pendingVideoId = null;
          db.ref("karaoke/status/waitingForPlay").set(false);
          db.ref("karaoke/current").set(null);
          showTvScreen("idle");
          return;
        }
        const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
        const [nextKey, nextSong] = entries[0];

        if (cur) db.ref("karaoke/history").push(cur);
        db.ref("karaoke/queue/" + nextKey).remove();
        db.ref("karaoke/current").set(nextSong);

        if (autoStartEnabled) {
          const singerEl = document.getElementById("tv-next-singer");
          const titleEl = document.getElementById("tv-next-song-title");
          if (singerEl) singerEl.innerText = nextSong.singer;
          if (titleEl) titleEl.innerText = nextSong.title;
          showTvScreen("next");
          setTimeout(() => {
            isTransitioning = false;
            startCurrentVideo(nextSong);
          }, 5000);
        } else {
          isTransitioning = false;
          showNextUpAndWait(nextSong);
        }
      });
    }, 4500);
  });
}

function tvPrepareNext() {
  db.ref("karaoke/queue").once("value").then((snap) => {
    const data = snap.val();
    if (!data) {
      db.ref("karaoke/current").set(null);
      showTvScreen("idle");
      return;
    }
    const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const [firstKey, nextSong] = entries[0];
    db.ref("karaoke/current").set(nextSong);
    db.ref("karaoke/queue/" + firstKey).remove();
  });
}
