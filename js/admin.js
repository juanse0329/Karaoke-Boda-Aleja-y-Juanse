let isMuted = false;
let isSeeking = false;

function formatTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function initAdmin() {
  const autoToggle = document.getElementById("admin-autostart-toggle");
  if (autoToggle) {
    db.ref("karaoke/settings/autoStart").on("value", (snap) => {
      autoToggle.checked = snap.val() === true;
    });
    autoToggle.addEventListener("change", (e) => {
      db.ref("karaoke/settings/autoStart").set(e.target.checked);
    });
  }

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("admin-now-playing");
    if (nowEl) {
      nowEl.innerText = cur
        ? `${cur.title} — ${cur.singer}`
        : "Ninguna canción activa";
    }
    if (!cur) {
      const slider = document.getElementById("admin-progress-slider");
      const curTimeEl = document.getElementById("admin-progress-current");
      const durTimeEl = document.getElementById("admin-progress-duration");
      if (slider) {
        slider.value = 0;
        slider.max = 100;
      }
      if (curTimeEl) curTimeEl.innerText = "0:00";
      if (durTimeEl) durTimeEl.innerText = "0:00";
    }
  });

  db.ref("karaoke/progress").on("value", (snap) => {
    const p = snap.val();
    const slider = document.getElementById("admin-progress-slider");
    const curTimeEl = document.getElementById("admin-progress-current");
    const durTimeEl = document.getElementById("admin-progress-duration");
    if (!slider || !curTimeEl || !durTimeEl) return;

    if (!p || !p.duration) {
      if (!isSeeking) {
        slider.value = 0;
        slider.max = 100;
      }
      curTimeEl.innerText = "0:00";
      durTimeEl.innerText = "0:00";
      return;
    }

    const duration = Math.max(1, Number(p.duration) || 1);
    const currentTime = Math.min(duration, Math.max(0, Number(p.currentTime) || 0));

    if (!isSeeking) {
      slider.max = duration;
      slider.value = currentTime;
    }
    curTimeEl.innerText = formatTime(currentTime);
    durTimeEl.innerText = formatTime(duration);
  });

  db.ref("karaoke/queue").on("value", (snap) => {
    const data = snap.val() || {};
    const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));

    const qDiv = document.getElementById("admin-queue");
    const sDiv = document.getElementById("admin-singers");
    if (!qDiv) return;

    if (!entries.length) {
      qDiv.innerHTML = "<p style='color:#777; font-size:0.9rem;'>La cola está vacía.</p>";
      if (sDiv) sDiv.innerHTML = "<p style='color:#777; font-size:0.9rem;'>Nadie en espera.</p>";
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
      const uniqueSingers = [...new Set(entries.map(([, item]) => item.singer))];
      sDiv.innerHTML = uniqueSingers
        .map((s) => `<span class="singer-pill">🎤 ${s}</span>`).join("");
    }
  });
}

function seekVideo(val) {
  isSeeking = true;
  const seconds = Number(val) || 0;
  const curTimeEl = document.getElementById("admin-progress-current");
  if (curTimeEl) curTimeEl.innerText = formatTime(seconds);
  sendCommand("seek", seconds);
  setTimeout(() => {
    isSeeking = false;
  }, 400);
}

function sendCommand(action, value = null) {
  db.ref("karaoke/command").set({ action, value, ts: Date.now() });
}

function stopAndGoToNextTurn() {
  sendCommand("stopNext", null);
}

function setVolume(val) {
  const volEl = document.getElementById("admin-volume-val");
  if (volEl) volEl.innerText = val + "%";
  sendCommand("volume", Number(val));
}

function toggleMute() {
  isMuted = !isMuted;
  const btn = document.getElementById("btn-mute");
  if (btn) btn.innerText = isMuted ? "🔇" : "🔊";
  sendCommand("mute", isMuted);
}

function cancelCurrentAndIdle() {
  db.ref("karaoke/current").set(null);
  db.ref("karaoke/progress").set(null);
  sendCommand("idle");
}

function removeFromQueue(id) {
  db.ref("karaoke/queue/" + id).remove();
}

function moveQueueItem(id, direction) {
  db.ref("karaoke/queue").once("value").then((snap) => {
    const data = snap.val() || {};
    const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
    const idx = entries.findIndex(([k]) => k === id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= entries.length) return;

    const [idA, itemA] = entries[idx];
    const [idB, itemB] = entries[swapIdx];
    const tempOrder = itemA.order || idx;
    db.ref("karaoke/queue/" + idA + "/order").set(itemB.order || swapIdx);
    db.ref("karaoke/queue/" + idB + "/order").set(tempOrder);
  });
}

function playNext() {
  db.ref("karaoke/current").once("value").then((curSnap) => {
    const cur = curSnap.val();
    if (cur) db.ref("karaoke/history").push(cur);
    db.ref("karaoke/queue").once("value").then((snap) => {
      const data = snap.val();
      if (!data) {
        db.ref("karaoke/current").set(null);
        sendCommand("idle");
        return;
      }
      const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
      const [firstKey, nextSong] = entries[0];
      db.ref("karaoke/current").set(nextSong);
      db.ref("karaoke/queue/" + firstKey).remove();
    });
  });
}

function playPrevious() {
  db.ref("karaoke/history").once("value").then((snap) => {
    const data = snap.val();
    if (!data) return;
    const entries = Object.entries(data);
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
  if (!match) {
    alert("No se encontró un ID válido de YouTube en ese enlace.");
    return;
  }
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
  alert("Canción agregada a la fila.");
}
