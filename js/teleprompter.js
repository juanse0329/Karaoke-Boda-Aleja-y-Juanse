let tpPlayer = null;
let tpUnlocked = false;
let tpCurrentVideoId = null;
let tpCurrentSong = null;
let tpSyncTimer = null;
let tpInitialized = false;

function ensureTpPlayer(onReadyCallback) {
  if (tpPlayer && typeof tpPlayer.loadVideoById === "function") {
    if (typeof onReadyCallback === "function") onReadyCallback();
    return;
  }

  if (typeof YT === "undefined" || typeof YT.Player !== "function") {
    setTimeout(() => ensureTpPlayer(onReadyCallback), 400);
    return;
  }

  const host = document.getElementById("tp-player-container");
  if (!host) return;

  if (!document.getElementById("tp-player")) {
    const div = document.createElement("div");
    div.id = "tp-player";
    host.insertBefore(div, host.firstChild);
  }

  tpPlayer = new YT.Player("tp-player", {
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
        if (typeof onReadyCallback === "function") onReadyCallback();
      }
    }
  });
}

function showTpScreen(screen) {
  const viewTp = document.getElementById("view-teleprompter");
  document.getElementById("tp-idle")?.classList.add("hidden");
  document.getElementById("tp-congrats")?.classList.add("hidden");
  document.getElementById("tp-next-up")?.classList.add("hidden");
  document.getElementById("tp-watermark")?.classList.add("hidden");

  if (screen === "player") {
    viewTp?.classList.add("tp-fullscreen-video");
    document.getElementById("tp-watermark")?.classList.remove("hidden");
  } else {
    viewTp?.classList.remove("tp-fullscreen-video");
    if (screen === "idle") document.getElementById("tp-idle")?.classList.remove("hidden");
    if (screen === "congrats") document.getElementById("tp-congrats")?.classList.remove("hidden");
    if (screen === "next") document.getElementById("tp-next-up")?.classList.remove("hidden");
  }
}

function applyTpProgressSync(song, prog) {
  if (!song || !song.videoId) return;
  tpCurrentSong = song;

  const baseSec = prog && typeof prog.currentTime === "number" ? prog.currentTime : 0;
  const elapsedSec = prog && prog.ts ? Math.max(0, (Date.now() - prog.ts) / 1000) : 0;
  const targetSec = Math.max(0, Math.floor(baseSec + elapsedSec));
  const isVideoActive = prog && prog.videoId === song.videoId && (prog.playerState === 1 || prog.playerState === 2 || prog.playerState === 3 || baseSec > 0);

  if (!isVideoActive) {
    tpCurrentVideoId = null;
    if (tpPlayer && typeof tpPlayer.stopVideo === "function") {
      try { tpPlayer.stopVideo(); } catch (e) {}
    }
    const singerEl = document.getElementById("tp-next-singer");
    const titleEl = document.getElementById("tp-next-song-title");
    if (singerEl) singerEl.innerText = song.singer || "Siguiente cantante";
    if (titleEl) titleEl.innerText = song.title || "";
    showTpScreen("next");
    return;
  }

  showTpScreen("player");
  ensureTpPlayer(() => {
    try {
      if (tpCurrentVideoId !== song.videoId) {
        tpCurrentVideoId = song.videoId;
        if (typeof tpPlayer.loadVideoById === "function") {
          tpPlayer.loadVideoById({ videoId: song.videoId, startSeconds: targetSec });
        }
      } else if (typeof tpPlayer.getCurrentTime === "function") {
        const localSec = tpPlayer.getCurrentTime() || 0;
        if (Math.abs(localSec - targetSec) > 3 && typeof tpPlayer.seekTo === "function") {
          tpPlayer.seekTo(targetSec, true);
        }
      }

      if (prog && prog.playerState === 2 && typeof tpPlayer.pauseVideo === "function") {
        tpPlayer.pauseVideo();
      } else if (tpUnlocked && typeof tpPlayer.playVideo === "function") {
        tpPlayer.playVideo();
      }
    } catch (e) {}
  });
}

function refreshTpOnce() {
  if (typeof db === "undefined") return;
  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    const nowEl = document.getElementById("tp-now-playing");
    if (!cur) {
      tpCurrentSong = null;
      tpCurrentVideoId = null;
      if (nowEl) nowEl.innerText = "Esperando canción...";
      if (tpPlayer && typeof tpPlayer.stopVideo === "function") {
        try { tpPlayer.stopVideo(); } catch (e) {}
      }
      showTpScreen("idle");
      return;
    }

    if (nowEl) nowEl.innerHTML = `<strong>${cur.singer}</strong><br>${cur.title}`;
    db.ref("karaoke/progress").once("value").then((pSnap) => {
      applyTpProgressSync(cur, pSnap.val());
    }).catch(() => {});
  }).catch(() => {});
}

function initTeleprompter() {
  ensureTpPlayer();

  const btnStart = document.getElementById("btn-tp-start-audio");
  if (btnStart && !btnStart.dataset.bound) {
    btnStart.dataset.bound = "true";
    btnStart.addEventListener("click", () => {
      tpUnlocked = true;
      btnStart.classList.add("hidden");
      ensureTpPlayer(() => {
        refreshTpOnce();
        if (tpPlayer && typeof tpPlayer.playVideo === "function" && tpCurrentVideoId) {
          try { tpPlayer.playVideo(); } catch (e) {}
        }
      });
    });
  }

  if (tpInitialized || typeof db === "undefined") {
    refreshTpOnce();
    return;
  }
  tpInitialized = true;

  db.ref("karaoke/queue").on("value", (snap) => {
    const data = snap.val() || {};
    const items = Object.values(data).sort((a, b) => (a.order || 0) - (b.order || 0));
    const qDiv = document.getElementById("tp-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((item, i) => `
            <div class="tv-queue-item">
              <strong>${i + 1}. ${item.singer}</strong><br>
              <span style="opacity:0.85;">${item.title}</span>
            </div>`).join("")
        : "<p style='opacity:0.65; font-size:0.85rem;'>La fila está vacía</p>";
    }
  });

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tp-now-playing");
    if (!cur) {
      tpCurrentSong = null;
      tpCurrentVideoId = null;
      if (nowEl) nowEl.innerText = "Esperando canción...";
      if (tpPlayer && typeof tpPlayer.stopVideo === "function") {
        try { tpPlayer.stopVideo(); } catch (e) {}
      }
      showTpScreen("idle");
      return;
    }

    tpCurrentSong = cur;
    if (nowEl) nowEl.innerHTML = `<strong>${cur.singer}</strong><br>${cur.title}`;
    db.ref("karaoke/progress").once("value").then((pSnap) => {
      applyTpProgressSync(cur, pSnap.val());
    }).catch(() => {});
  });

  db.ref("karaoke/progress").on("value", (snap) => {
    const prog = snap.val();
    if (!tpCurrentSong) return;
    applyTpProgressSync(tpCurrentSong, prog);
  });

  if (tpSyncTimer) clearInterval(tpSyncTimer);
  tpSyncTimer = setInterval(() => {
    if (tpCurrentSong && tpCurrentVideoId) {
      db.ref("karaoke/progress").once("value").then((pSnap) => {
        applyTpProgressSync(tpCurrentSong, pSnap.val());
      }).catch(() => {});
    }
  }, 4000);
}
