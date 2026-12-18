// Espejo puro de TV: sin reproductor propio de YouTube ni salida de audio.
let tpInitialized = false;

function showTpScreen(screen) {
  const viewTp = document.getElementById("view-teleprompter");
  ["tp-idle", "tp-live", "tp-congrats", "tp-next-up"].forEach((id) => {
    document.getElementById(id)?.classList.add("hidden");
  });
  document.getElementById("tp-watermark")?.classList.add("hidden");

  if (screen === "live") {
    viewTp?.classList.add("tp-playing");
    document.body.classList.add("video-playing");
    document.getElementById("tp-live")?.classList.remove("hidden");
    document.getElementById("tp-watermark")?.classList.remove("hidden");
  } else {
    viewTp?.classList.remove("tp-playing");
    document.body.classList.remove("video-playing");
    if (screen === "idle") document.getElementById("tp-idle")?.classList.remove("hidden");
    if (screen === "congrats") document.getElementById("tp-congrats")?.classList.remove("hidden");
    if (screen === "next") document.getElementById("tp-next-up")?.classList.remove("hidden");
  }
}

function initTeleprompter() {
  if (tpInitialized || typeof db === "undefined") return;
  tpInitialized = true;

  db.ref("karaoke/queue").on("value", (snap) => {
    const items = Object.values(snap.val() || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
    const qDiv = document.getElementById("tp-queue");
    if (qDiv) {
      qDiv.innerHTML = items.length
        ? items.slice(0, 6).map((it, i) => `<div class="tv-queue-item"><strong>${i + 1}. ${it.singer}</strong><br>${it.title}</div>`).join("")
        : "<p style='opacity:0.65;'>La fila está vacía</p>";
    }
  });

  db.ref("karaoke/current").on("value", (snap) => {
    const cur = snap.val();
    const nowEl = document.getElementById("tp-now-playing");
    if (!cur) {
      if (nowEl) nowEl.innerText = "Esperando canción...";
      showTpScreen("idle");
      return;
    }
    if (nowEl) nowEl.innerHTML = `<strong>${cur.singer}</strong><br>${cur.title}`;
    document.getElementById("tp-next-singer").innerText = cur.singer || "Siguiente cantante";
    document.getElementById("tp-next-song-title").innerText = cur.title || "";
    showTpScreen("next");
  });

  db.ref("karaoke/progress").on("value", (snap) => {
    const prog = snap.val();
    if (!prog || !prog.title) return;
    if (prog.playerState === 1 || prog.playerState === 2 || prog.playerState === 3) {
      document.getElementById("tp-live-singer").innerText = prog.singer || "Cantando ahora";
      document.getElementById("tp-live-title").innerText = prog.title || "";
      showTpScreen("live");
    }
  });
}
