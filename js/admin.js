let isMuted = false;
let isSeeking = false;
let waitAudioRemoteOn = true;
let applauseAudioRemoteOn = true;

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function initAdminAudioControls() {
  db.ref("karaoke/settings/waitAudio").on("value", (snap) => {
    waitAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-wait-audio");
    if (btn) btn.innerText = waitAudioRemoteOn ? "🎵 Espera (TV): ON" : "🎵 Espera (TV): OFF";
  });

  db.ref("karaoke/settings/applauseAudio").on("value", (snap) => {
    applauseAudioRemoteOn = snap.val() !== false;
    const btn = document.getElementById("btn-admin-applause-audio");
    if (btn) btn.innerText = applauseAudioRemoteOn ? "👏 Aplausos (TV): ON" : "👏 Aplausos (TV): OFF";
  });

  db.ref("karaoke/settings/audioVolume").on("value", (snap) => {
    const val = snap.val() !== null ? snap.val() : 60;
    const slider = document.getElementById("admin-audio-volume");
    const label = document.getElementById("admin-audio-volume-val");
    if (slider) slider.value = val;
    if (label) label.innerText = val + "%";
  });
}

function toggleWaitAudio() {
  db.ref("karaoke/settings/waitAudio").set(!waitAudioRemoteOn);
}

function toggleApplauseAudio() {
  db.ref("karaoke/settings/applauseAudio").set(!applauseAudioRemoteOn);
}

function triggerApplauseAudio() {
  db.ref("karaoke/audioCommand").set({ action: "applause", ts: Date.now() });
}

function setAudioVolume(val) {
  const num = Math.max(0, Math.min(100, Number(val) || 0));
  const label = document.getElementById("admin-audio-volume-val");
  if (label) label.innerText = num + "%";
  db.ref("karaoke/settings/audioVolume").set(num);
}

function initAdmin() {
  initAdminAudioControls();

  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    if (cur && !cur.videoId) {
      db.ref("karaoke/current").set(null);
    }
  }).catch(() => {});

  const autoToggle = document.getElementById("admin-autostart-toggle");
  if (autoToggle && !autoToggle.dataset.bound) {
    autoToggle.dataset.bound = "true";
    db.ref("karaoke/settings/autoStart").on("value", (snap) => { autoToggle.checked = snap.val() === true; });
    autoToggle.addEventListener("change", (e) => db.ref("karaoke/settings/autoStart").set(e.target.checked));
  }

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("admin-now-playing");
    if (nowEl) nowEl.innerText = cur ? `${cur.title} — ${cur.singer}` : "Ninguna canción activa";
  });

  db.ref("karaoke/progress").on("value", (snap) => {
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

  db.ref("karaoke/queue").on("value", (snap) => {
    const entries = Object.entries(snap.val() || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const qDiv = document.getElementById("admin-queue");
    const sDiv = document.getElementById("admin-singers");
    if (!qDiv) return;
    if (!entries.length) {
      qDiv.innerHTML = "<p style='color:#777;'>La cola está vacía.</p>";
      if (sDiv) sDiv.innerHTML = "<p style='color:#777;'>Nadie en espera.</p>";
      return;
    }
    qDiv.innerHTML = entries.map(([id, item], idx) => `
      <div class="queue-item">
        <div class="result-info">
          <div class="result-title">${idx + 1}. ${item.title}</div>
          <div class="result-meta">${item.singer}</div>
        </div>
        <div class="queue-actions">
          ${idx > 0 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', -1)">↑</button>` : ""}
          ${idx < entries.length - 1 ? `<button type="button" class="btn-secondary" onclick="moveQueueItem('${id}', 1)">↓</button>` : ""}
          <button type="button" class="btn-danger" onclick="removeFromQueue('${id}')">✕</button>
        </div>
      </div>`).join("");
    if (sDiv) {
      sDiv.innerHTML = [...new Set(entries.map(([, item]) => item.singer))].map((s) => `<span class="singer-pill">🎤 ${s}</span>`).join("");
    }
  });

  db.ref("karaoke/history").on("value", (snap) => {
    const hDiv = document.getElementById("admin-history");
    if (!hDiv) return;
    const data = snap.val() || {};
    const entries = Object.entries(data).reverse();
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
  db.ref("karaoke/history/" + id).once("value").then((snap) => {
    const song = snap.val();
    if (!song) return;
    const now = Date.now();
    db.ref("karaoke/queue").push({
      ...song,
      order: now,
      createdAt: now
    }).then(() => {
      db.ref("karaoke/history/" + id).remove();
    });
  });
}

function clearHistory() {
  if (!confirm("¿Seguro que quieres borrar todo el historial de canciones?")) return;
  db.ref("karaoke/history").remove();
}

function seekVideo(val) {
  isSeeking = true;
  sendCommand("seek", Number(val) || 0);
  setTimeout(() => { isSeeking = false; }, 400);
}
function sendCommand(action, value = null) { db.ref("karaoke/command").set({ action, value, ts: Date.now() }); }
function stopAndGoToNextTurn() { sendCommand("stopNext", null); }
function setVolume(val) { document.getElementById("admin-volume-val").innerText = val + "%"; sendCommand("volume", Number(val)); }
function toggleMute() { isMuted = !isMuted; document.getElementById("btn-mute").innerText = isMuted ? "🔇" : "🔊"; sendCommand("mute", isMuted); }
function cancelCurrentAndIdle() { db.ref("karaoke/current").set(null); db.ref("karaoke/progress").set(null); sendCommand("idle"); }
function removeFromQueue(id) { db.ref("karaoke/queue/" + id).remove(); }

function moveQueueItem(id, direction) {
  db.ref("karaoke/queue").once("value").then((snap) => {
    const entries = Object.entries(snap.val() || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const idx = entries.findIndex(([k]) => k === id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= entries.length) return;
    const [idA, a] = entries[idx];
    const [idB, b] = entries[swapIdx];
    db.ref("karaoke/queue/" + idA + "/order").set(b.order || swapIdx);
    db.ref("karaoke/queue/" + idB + "/order").set(a.order || idx);
  });
}

function playNext() {
  db.ref("karaoke/current").once("value").then((curSnap) => {
    if (curSnap.val()) db.ref("karaoke/history").push(curSnap.val());
    db.ref("karaoke/queue").once("value").then((qSnap) => {
      const data = qSnap.val();
      if (!data) { db.ref("karaoke/current").set(null); sendCommand("idle"); return; }
      const [firstKey, nextSong] = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0))[0];
      db.ref("karaoke/current").set(nextSong);
      db.ref("karaoke/queue/" + firstKey).remove();
    });
  });
}

function playPrevious() {
  db.ref("karaoke/history").once("value").then((snap) => {
    const entries = Object.entries(snap.val() || {});
    if (!entries.length) return;
    const [lastKey, prevSong] = entries[entries.length - 1];
    db.ref("karaoke/current").set(prevSong);
    db.ref("karaoke/history/" + lastKey).remove();
  });
}

function adminAddByUrl() {
  const singer = document.getElementById("admin-add-singer").value.trim() || "Invitado";
  const title = document.getElementById("admin-add-title").value.trim() || "Canción seleccionada";
  const url = document.getElementById("admin-add-url").value.trim();
  const match = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
  if (!match) return alert("Enlace de YouTube no válido.");
  const now = Date.now();
  db.ref("karaoke/queue").push({
    videoId: match[1],
    title,
    thumb: `https://img.youtube.com/vi/${match[1]}/mqdefault.jpg`,
    singer,
    order: now,
    createdAt: now
  });
  document.getElementById("admin-add-singer").value = "";
  document.getElementById("admin-add-title").value = "";
  document.getElementById("admin-add-url").value = "";
}
