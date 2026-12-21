let isMuted = false;
let isSeeking = false;
let waitAudioRemoteOn = true;
let applauseAudioRemoteOn = true;
let soloLocalOn = false;
let adminLatestCurrent = null;
let adminLatestQueue = {};
let adminLatestHistory = {};
let adminListenersBound = false;

function throttleTrailing(fn, ms) {
  let last = 0;
  let timer = null;
  let pendingArgs = null;
  return function (...args) {
    const now = Date.now();
    if (now - last >= ms) {
      last = now;
      fn(...args);
      return;
    }
    pendingArgs = args;
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        if (pendingArgs) fn(...pendingArgs);
        pendingArgs = null;
      }, ms - (now - last));
    }
  };
}

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function setStatusRow(key, level, text) {
  const dot = document.querySelector(`#admin-status-panel .status-dot[data-st="${key}"]`);
  if (dot) dot.className = `status-dot dot-${level}`;
  const val = document.getElementById(`st-${key}`);
  if (val) val.textContent = text;
}

function renderSyncStatusBadge(status) {
  if (!status) return;
  const isLan = status.manualMode === "lan";

  const modeEl = document.getElementById("conn-mode-text");
  if (modeEl) modeEl.textContent = `Modo activo: ${isLan ? "LAN (servidor del PC)" : "Nube (Firebase)"}`;

  // Internet
  setStatusRow("internet", status.wanOnline ? "ok" : "bad", status.wanOnline ? "Conectado" : "Sin internet");

  // Servidor LAN
  if (status.lanReachable) {
    const extra = [];
    if (typeof status.lanLatencyMs === "number") extra.push(`${status.lanLatencyMs} ms`);
    if (typeof status.lanClients === "number") extra.push(`${status.lanClients} dispositivo${status.lanClients === 1 ? "" : "s"}`);
    setStatusRow("lan", "ok", `Responde${extra.length ? " · " + extra.join(" · ") : ""}`);
  } else {
    setStatusRow("lan", isLan ? "bad" : "warn", "Sin respuesta");
  }

  // Firebase
  if (status.hasFirebase === false) setStatusRow("firebase", "unknown", "No configurado");
  else if (status.firebaseConnected === true) setStatusRow("firebase", "ok", "Conectado");
  else if (status.firebaseConnected === false) setStatusRow("firebase", isLan ? "warn" : "bad", "Sin conexión");
  else setStatusRow("firebase", "unknown", "Verificando…");

  // Búsqueda de YouTube
  if (status.effectiveSoloLocal) {
    setStatusRow("search", "warn", status.soloLocalManual ? "Deshabilitada (solo local)" : "Deshabilitada (sin internet)");
  } else {
    setStatusRow("search", "ok", "Disponible");
  }

  // Punto general (visible aunque el desplegable esté cerrado): depende del canal en uso
  let overall = "ok";
  if (isLan) {
    if (!status.lanReachable) overall = "bad";
  } else if (!status.wanOnline || status.firebaseConnected === false) {
    overall = "bad";
  } else if (status.firebaseConnected == null && status.hasFirebase !== false) {
    overall = "unknown";
  }
  if (overall === "ok" && status.effectiveSoloLocal) overall = "warn";
  const dot = document.getElementById("conn-dot");
  if (dot) dot.className = `status-dot dot-${overall}`;

  const btnCloud = document.getElementById("btn-mode-cloud");
  const btnLan = document.getElementById("btn-mode-lan");
  if (btnCloud) btnCloud.classList.toggle("is-active", !isLan);
  if (btnLan) btnLan.classList.toggle("is-active", isLan);
}

// Mientras el panel Admin está abierto, revisa el servidor LAN cada pocos segundos
let adminHealthTimer = null;
function startAdminHealthPolling() {
  if (adminHealthTimer) return;
  adminHealthTimer = setInterval(() => {
    if (document.getElementById("view-admin")?.classList.contains("hidden")) return;
    KaraokeSync.checkLanHealth(true);
  }, 8000);
}

function initAdminConnection() {
  const urlInput = document.getElementById("admin-lan-url");
  if (urlInput && !urlInput.dataset.filled) {
    urlInput.dataset.filled = "true";
    urlInput.value = typeof window.getLanServerUrl === "function" ? window.getLanServerUrl() : "";
  }
  const btnCloud = document.getElementById("btn-mode-cloud");
  const btnLan = document.getElementById("btn-mode-lan");
  const btnSave = document.getElementById("btn-lan-save");
  if (btnCloud && !btnCloud.dataset.bound) {
    btnCloud.dataset.bound = "true";
    btnCloud.addEventListener("click", () => applyManualMode("cloud"));
  }
  if (btnLan && !btnLan.dataset.bound) {
    btnLan.dataset.bound = "true";
    btnLan.addEventListener("click", () => applyManualMode("lan"));
  }
  const btnHere = document.getElementById("btn-reload-here");
  if (btnHere && !btnHere.dataset.bound) {
    btnHere.dataset.bound = "true";
    btnHere.addEventListener("click", async () => {
      btnHere.disabled = true;
      try {
        // Borra la caché guardada y el service worker para traer la versión más nueva
        if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); }
        if (navigator.serviceWorker) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch (e) {}
      await KaraokeSync.refreshAppFiles();
      location.reload();
    });
  }
  const btnReload = document.getElementById("btn-reload-all");
  if (btnReload && !btnReload.dataset.bound) {
    btnReload.dataset.bound = "true";
    btnReload.addEventListener("click", async () => {
      const msg = document.getElementById("reload-all-msg");
      const ok = window.confirm("¿Actualizar todos los dispositivos con la página abierta?\n\nLa TV esperará a que termine la canción que esté sonando.");
      if (!ok) return;
      btnReload.disabled = true;
      const sent = await KaraokeSync.reloadAll();
      if (msg) {
        msg.textContent = sent ? "Orden enviada. Este panel también se actualizará en unos segundos." : "No se pudo enviar la orden (sin conexión).";
        msg.classList.remove("hidden");
      }
      btnReload.disabled = false;
      if (sent) setTimeout(async () => { await KaraokeSync.refreshAppFiles(); location.reload(); }, 3000);
    });
  }
  startAdminHealthPolling();
  if (btnSave && !btnSave.dataset.bound) {
    btnSave.dataset.bound = "true";
    btnSave.addEventListener("click", () => {
      if (urlInput && typeof window.setLanServerUrl === "function") {
        urlInput.value = window.setLanServerUrl(urlInput.value);
      }
      const st = KaraokeSync.getStatus();
      if (st.manualMode === "lan") KaraokeSync.setMode("lan");
      else KaraokeSync.checkLanHealth(true);
    });
  }
}

function initAdminAudioControls() {
  KaraokeSync.on("karaoke/settings/waitAudio", (snap) => {
    waitAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-wait-audio");
    if (btn) btn.innerHTML = `${icon("note")}<span>Espera (TV): ${waitAudioRemoteOn ? "ON" : "OFF"}</span>`;
  });

  KaraokeSync.on("karaoke/settings/applauseAudio", (snap) => {
    applauseAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-applause-audio");
    if (btn) btn.innerHTML = `👏 <span>Aplausos (TV): ${applauseAudioRemoteOn ? "ON" : "OFF"}</span>`;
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
  // setMode ya publica el modo en Firebase para que los demás dispositivos lo sigan
  KaraokeSync.setMode(mode === "lan" ? "lan" : "cloud");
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
  KaraokeSync.sendAudioCommand("applause");
}

const pushAudioVolume = throttleTrailing((num) => KaraokeSync.setSetting("audioVolume", num), 200);

function setAudioVolume(val) {
  const num = Math.max(0, Math.min(100, Number(val) || 0));
  const label = document.getElementById("admin-audio-volume-val");
  if (label) label.innerText = num + "%";
  pushAudioVolume(num);
}

function initAdmin() {
  initAdminConnection();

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

  // Los listeners de datos se registran una sola vez, aunque se cambie de vista varias veces
  if (adminListenersBound) return;
  adminListenersBound = true;
  initAdminAudioControls();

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
      const offlineTag = (!isLocal && !st.wanOnline && st.manualMode !== "lan") ? " • <span style='color:#6E5648;'>Sin conexión</span>" : "";
      return `
        <div class="queue-item">
          <div class="result-info">
            <div class="result-title">${idx + 1}. ${escapeHtml(item.title)}</div>
            <div class="result-meta">${escapeHtml(item.singer)} (${isLocal ? "Local" : "YouTube"})${offlineTag}</div>
          </div>
          <div class="queue-actions">
            ${idx > 0 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', -1)">↑</button>` : ""}
            ${idx < entries.length - 1 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', 1)">↓</button>` : ""}
            <button type="button" class="btn-danger" onclick="removeFromQueue('${id}')">✕</button>
          </div>
        </div>`;
    }).join("");
    if (sDiv) {
      sDiv.innerHTML = [...new Set(entries.map(([, item]) => item.singer))].map((s) => `<span class="singer-pill">🎤 ${escapeHtml(s)}</span>`).join("");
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
          <div class="result-title">${escapeHtml(item.title || "Canción")}</div>
          <div class="result-meta">${escapeHtml(item.singer || "Invitado")}</div>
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
  KaraokeSync.removeHistoryItem(id);
}

function clearHistory() {
  if (!confirm("¿Seguro que quieres borrar todo el historial de canciones?")) return;
  KaraokeSync.clearHistory();
}

function seekDragStart() { isSeeking = true; }
function seekVideo(val) {
  isSeeking = true;
  sendCommand("seek", Number(val) || 0);
  setTimeout(() => { isSeeking = false; }, 600);
}
function sendCommand(action, value = null) { KaraokeSync.sendCommand(action, value); }
function stopAndGoToNextTurn() { sendCommand("stopNext", null); }
const pushVolume = throttleTrailing((num) => sendCommand("volume", num), 150);
function setVolume(val) { document.getElementById("admin-volume-val").innerText = val + "%"; pushVolume(Number(val)); }
function toggleMute() { isMuted = !isMuted; document.getElementById("btn-mute").innerHTML = icon(isMuted ? "mute" : "volume"); sendCommand("mute", isMuted); }
function cancelCurrentAndIdle() {
  // La canción cancelada también queda en el historial (así se puede volver a ponerla en la cola)
  if (adminLatestCurrent) KaraokeSync.pushHistoryItem(adminLatestCurrent);
  KaraokeSync.setCurrent(null); KaraokeSync.setProgress(null); sendCommand("idle");
}
function removeFromQueue(id) { KaraokeSync.removeQueueItem(id); }

function moveQueueItem(id, direction) {
  const entries = Object.entries(adminLatestQueue || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const idx = entries.findIndex(([k]) => k === id);
  const swapIdx = idx + direction;
  if (idx < 0 || swapIdx < 0 || swapIdx >= entries.length) return;
  const [idA, a] = entries[idx];
  const [idB, b] = entries[swapIdx];
  let orderA = Number.isFinite(a.order) ? a.order : idx;
  let orderB = Number.isFinite(b.order) ? b.order : swapIdx;
  if (orderA === orderB) { orderA = idx; orderB = swapIdx; }
  const nextQueue = { ...(adminLatestQueue || {}) };
  nextQueue[idA] = { ...a, order: orderB };
  nextQueue[idB] = { ...b, order: orderA };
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
  if (adminLatestCurrent) {
    // La canción actual no se pierde: vuelve al inicio de la cola
    const orders = Object.values(adminLatestQueue || {}).map((q) => Number(q.order)).filter(Number.isFinite);
    const firstOrder = orders.length ? Math.min(...orders) : Date.now();
    KaraokeSync.pushQueueItem({ ...adminLatestCurrent, order: firstOrder - 1 });
  }
  KaraokeSync.setCurrent(prevSong);
  KaraokeSync.removeHistoryItem(lastKey);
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