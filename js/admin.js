let isMuted = false;
let isSeeking = false;
let waitAudio = null;
let applauseAudio = null;
let waitAudioOn = false;

function ensureAudioPlayers() {
  if (!waitAudio) {
    waitAudio = new Audio((typeof AUDIO_PATHS !== "undefined" && AUDIO_PATHS.wait) || "audio/espera.mp3");
    waitAudio.loop = true;
    waitAudio.volume = 0.6;
  }
  if (!applauseAudio) {
    applauseAudio = new Audio((typeof AUDIO_PATHS !== "undefined" && AUDIO_PATHS.applause) || "audio/aplausos.mp3");
    applauseAudio.volume = 0.8;
  }
}

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function setBackgroundLayer(preset) {
  document.body.classList.remove("bg-layer-soft", "bg-layer-warm", "bg-layer-off");
  if (preset === "soft") document.body.classList.add("bg-layer-soft");
  if (preset === "warm") document.body.classList.add("bg-layer-warm");
  if (preset === "off") document.body.classList.add("bg-layer-off");
  db.ref("karaoke/settings/bgPreset").set(preset).catch(() => {});
}

function toggleWaitAudio() {
  ensureAudioPlayers();
  waitAudioOn = !waitAudioOn;
  const btn = document.getElementById("btn-admin-wait-audio");
  if (waitAudioOn) {
    waitAudio.play().catch(() => {});
    if (btn) btn.innerText = "🎵 Espera: ON";
  } else {
    waitAudio.pause();
    if (btn) btn.innerText = "🎵 Espera: OFF";
  }
}

function triggerApplauseAudio() {
  ensureAudioPlayers();
  applauseAudio.currentTime = 0;
  applauseAudio.play().catch(() => {});
}

function setAudioVolume(val) {
  ensureAudioPlayers();
  const vol = Math.max(0, Math.min(1, Number(val) / 100));
  waitAudio.volume = vol;
  applauseAudio.volume = vol;
}

function initAdmin() {
  ensureAudioPlayers();

  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    if (cur && (!cur.videoId && !cur.localUrl)) {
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
    if (cur && waitAudioOn && waitAudio) {
      waitAudio.pause();
    }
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
    source: "youtube",
    videoId: match[1],
    localUrl: "",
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
