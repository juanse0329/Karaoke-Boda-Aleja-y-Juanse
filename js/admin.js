let isMuted = false;
let isSeeking = false;
let waitAudioRemoteOn = true;
let applauseAudioRemoteOn = true;
let soloLocalOn = false;
let adminLatestCurrent = null;
let adminLatestQueue = {};
let adminLatestHistory = {};

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function renderSyncStatusBadge(status) {
  const el = document.getElementById("admin-sync-status");
  if (!el || !status) return;
  const modeLabel = status.manualMode === "lan" ? "LAN (Manual)" : "Híbrido/Nube (Manual)";
  const conn = status.manualMode === "lan"
    ? (status.lanReachable ? "PC OK" : "PC sin respuesta")
    : (status.wanOnline ? "Firebase OK" : "Sin WAN");
  const searchTag = status.soloLocalManual ? " • Buscador: Solo local" : "";
  el.innerText = `${modeLabel} • ${conn}${searchTag}`;
}

function initAdminAudioControls() {
  KaraokeSync.on("karaoke/settings/waitAudio", (snap) => {
    waitAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-wait-audio");
    if (btn) btn.innerText = waitAudioRemoteOn ? "🎵 Espera (TV): ON" : "🎵 Espera (TV): OFF";
  });

  KaraokeSync.on("karaoke/settings/applauseAudio", (snap) => {
    applauseAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-applause-audio");
    if (btn) btn.innerText = applauseAudioRemoteOn ? "👏 Aplausos (TV): ON" : "👏 Aplausos (TV): OFF";
  });

  KaraokeSync.on("karaoke/settings/audioVolume", (snap) => {
    const val = snap.val() !== null ? snap.val() : 60;
    const slider = document.getElementById("admin-audio-volume");
    const label = document.getElementById("admin-audio-volume-val");
    if (slider) slider.value = val;
    if (label) label.innerText = val + "%";
  });

  KaraokeSync.on("karaoke/settings/soloLocal", (snap) => {
    soloLocalOn = snap.val() === true;
    const toggle = document.getElementById("admin-solo-local-toggle");
    if (toggle && toggle.checked !== soloLocalOn) toggle.checked = soloLocalOn;
  });

  KaraokeSync.on("karaoke/syncStatus", (snap) => {
    renderSyncStatusBadge(snap.val());
  });
}

function applyManualMode(mode) {
  const normalized = mode === "lan" ? "lan" : "cloud";
  KaraokeSync.setMode(normalized);
  if (typeof db !== "undefined" && typeof HAS_FIREBASE !== "undefined" && HAS_FIREBASE) {
    db.ref("karaoke/settings/manualMode").set(normalized).catch(() => {});
  }
}

function setSoloLocalEmergency(enabled) {
  soloLocalOn = Boolean(enabled);
  const toggle = document.getElementById("admin-solo-local-toggle");
  if (toggle && toggle.checked !== soloLocalOn) toggle.checked = soloLocalOn;
  KaraokeSync.setSoloLocal(soloLocalOn);
}

function toggleSoloLocal() {
  setSoloLocalEmergency(!soloLocalOn);
}

function toggleWaitAudio() {
  KaraokeSync.setSetting("waitAudio", !waitAudioRemoteOn);
}

function toggleApplauseAudio() {
  KaraokeSync.setSetting("applauseAudio", !applauseAudioRemoteOn);
}

function triggerApplauseAudio() {
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/audioCommand").set({ action: "applause", ts: Date.now() }).catch(() => {});
  }
}

function setAudioVolume(val) {
  const num = Math.max(0, Math.min(100, Number(val) || 0));
  const label = document.getElementById("admin-audio-volume-val");
  if (label) label.innerText = num + "%";
  KaraokeSync.setSetting("audioVolume", num);
}

function initAdmin() {
  initAdminAudioControls();

  const soloToggle = document.getElementById("admin-solo-local-toggle");
  if (soloToggle && !soloToggle.dataset.bound) {
    soloToggle.dataset.bound = "true";
    soloToggle.addEventListener("change", (e) => setSoloLocalEmergency(e.target.checked));
  }

  const autoToggle = document.getElementById("admin-autostart-toggle");
  if (autoToggle && !autoToggle.dataset.bound) {
    autoToggle.dataset.bound = "true";
    KaraokeSync.on("karaoke/settings/autoStart", (snap) => {
      const val = snap.val() === true;
      if (autoToggle.checked !== val) autoToggle.checked = val;
    });
    autoToggle.addEventListener("change", (e) => KaraokeSync.setSetting("autoStart", e.target.checked));
  }

  KaraokeSync.on("karaoke/current", (snap) => {
    const cur = snap.val();
    adminLatestCurrent = cur || null;
    const nowEl = document.getElementById("admin-now-playing");
    if (nowEl) nowEl.innerText = cur ? `${cur.title} — ${cur.singer}` : "Ninguna canción activa";
  });

  KaraokeSync.on("karaoke/progress", (snap) => {
    const p = snap.val();
    const slider = document.getElementById("admin-progress-slider");
    const curEl = document.getElementById("admin-progress-current");
    const durEl = document.getElementById("admin-progress-duration");
    if (!slider || !curEl || !durEl) return;
    if (!p || !p.duration) {
      if (!isSeeking) { slider.value = 0; slider.max = 100; }
      curEl.innerText = "0:00"; durEl.innerText = "0:00";
      return;
    }
    if (!isSeeking) { slider.max = p.duration; slider.value = p.currentTime || 0; }
    curEl.innerText = formatTime(p.currentTime);
    durEl.innerText = formatTime(p.duration);
  });

  KaraokeSync.on("karaoke/queue", (snap) => {
    adminLatestQueue = snap.val() || {};
    const entries = Object.entries(adminLatestQueue).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const qDiv = document.getElementById("admin-queue");
    const sDiv = document.getElementById("admin-singers");
    if (!qDiv) return;
    if (!entries.length) {
      qDiv.innerHTML = "<p style='color:#777;'>La cola está vacía.</p>";
      if (sDiv) sDiv.innerHTML = "<p style='color:#777;'>Nadie en espera.</p>";
      return;
    }
    const st = KaraokeSync.getStatus();
    qDiv.innerHTML = entries.map(([id, item], idx) => {
      const isLocal = item.source === "local" || String(item.videoId || "").startsWith("local_");
      const offlineTag = (!isLocal && !st.wanOnline && st.manualMode !== "lan") ? " • <span style='color:#a84444;'>Sin conexión</span>" : "";
      return `
        <div class="queue-item">
          <div class="result-info">
            <div class="result-title">${idx + 1}. ${item.title}</div>
            <div class="result-meta">${item.singer} (${isLocal ? "Local" : "YouTube"})${offlineTag}</div>
          </div>
          <div class="queue-actions">
            ${idx > 0 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', -1)">↑</button>` : ""}
            ${idx < entries.length - 1 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', 1)">↓</button>` : ""}
            <button type="button" class="btn-danger" onclick="removeFromQueue('${id}')">✕</button>
          </div>
        </div>`;
    }).join("");
    if (sDiv) {
      sDiv.innerHTML = [...new Set(entries.map(([, item]) => item.singer))].map((s) => `<span class="singer-pill">🎤 ${s}</span>`).join("");
    }
  });

  KaraokeSync.on("karaoke/history", (snap) => {
    adminLatestHistory = snap.val() || {};
    const hDiv = document.getElementById("admin-history");
    if (!hDiv) return;
    const entries = Object.entries(adminLatestHistory).reverse();
    if (!entries.length) {
      hDiv.innerHTML = "<p style='color:#777; font-size:0.9rem;'>Aún no hay canciones en el historial.</p>";
      return;
    }
    hDiv.innerHTML = entries.map(([id, item]) => `
      <div class="queue-item">
        <div class="result-info">
          <div class="result-title">${item.title || "Canción"}</div>
          <div class="result-meta">${item.singer || "Invitado"}</div>
        </div>
        <div class="queue-actions">
          <button type="button" class="btn-primary" onclick="recallFromHistory('${id}')">↩ Volver a la cola</button>
        </div>
      </div>`).join("");
  });
}

function recallFromHistory(id) {
  const song = adminLatestHistory[id];
  if (!song) return;
  const now = Date.now();
  KaraokeSync.pushQueueItem({ ...song, order: now, createdAt: now });
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/history/" + id).remove().catch(() => {});
  }
}

function clearHistory() {
  if (!confirm("¿Seguro que quieres borrar todo el historial de canciones?")) return;
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/history").remove().catch(() => {});
  }
}

function seekVideo(val) {
  isSeeking = true;
  sendCommand("seek", Number(val) || 0);
  setTimeout(() => { isSeeking = false; }, 400);
}
function sendCommand(action, value = null) { KaraokeSync.sendCommand(action, value); }
function stopAndGoToNextTurn() { sendCommand("stopNext", null); }
function setVolume(val) { document.getElementById("admin-volume-val").innerText = val + "%"; sendCommand("volume", Number(val)); }
function toggleMute() { isMuted = !isMuted; document.getElementById("btn-mute").innerText = isMuted ? "🔇" : "🔊"; sendCommand("mute", isMuted); }
function cancelCurrentAndIdle() { KaraokeSync.setCurrent(null); KaraokeSync.setProgress(null); sendCommand("idle"); }
function removeFromQueue(id) { KaraokeSync.removeQueueItem(id); }

function moveQueueItem(id, direction) {
  const entries = Object.entries(adminLatestQueue || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const idx = entries.findIndex(([k]) => k === id);
  const swapIdx = idx + direction;
  if (idx < 0 || swapIdx < 0 || swapIdx >= entries.length) return;
  const [idA, a] = entries[idx];
  const [idB, b] = entries[swapIdx];
  const nextQueue = { ...(adminLatestQueue || {}) };
  nextQueue[idA] = { ...a, order: b.order || swapIdx };
  nextQueue[idB] = { ...b, order: a.order || idx };
  KaraokeSync.setQueue(nextQueue);
}

function playNext() {
  if (adminLatestCurrent) KaraokeSync.pushHistoryItem(adminLatestCurrent);
  const entries = Object.entries(adminLatestQueue || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  if (!entries.length) {
    KaraokeSync.setCurrent(null);
    sendCommand("idle");
    return;
  }
  const [firstKey, nextSong] = entries[0];
  KaraokeSync.setCurrent(nextSong);
  KaraokeSync.removeQueueItem(firstKey);
}

function playPrevious() {
  const entries = Object.entries(adminLatestHistory || {});
  if (!entries.length) return;
  const [lastKey, prevSong] = entries[entries.length - 1];
  KaraokeSync.setCurrent(prevSong);
  if (KaraokeSync.getStatus().manualMode !== "lan") {
    db.ref("karaoke/history/" + lastKey).remove().catch(() => {});
  }
}

function adminAddByUrl() {
  const singer = document.getElementById("admin-add-singer").value.trim() || "Invitado";
  const title = document.getElementById("admin-add-title").value.trim() || "Canción seleccionada";
  const url = document.getElementById("admin-add-url").value.trim();
  const match = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
  if (!match) return alert("Enlace de YouTube no válido.");
  const now = Date.now();
  KaraokeSync.pushQueueItem({
    videoId: match[1],
    title,
    thumb: `https://img.youtube.com/vi/${match[1]}/mqdefault.jpg`,
    singer,
    source: "youtube",
    order: now,
    createdAt: now
  });
  document.getElementById("admin-add-singer").value = "";
  document.getElementById("admin-add-title").value = "";
  document.getElementById("admin-add-url").value = "";
}