// Espejo en vivo por red local (WebRTC).
// La TV transmite su propia pantalla (sin sonido) y el teleprompter la recibe como video en vivo.
// El video viaja de dispositivo a dispositivo por el wifi; por internet/servidor solo pasan
// unos pocos mensajes de conexión (señalización) a través de KaraokeSync.sendRtc.

const RTC_ID = Math.random().toString(36).slice(2, 10);
const RTC_CONFIG = { iceServers: [] }; // solo red local: sin servidores STUN/TURN

function rtcSend(kind, extra) {
  return KaraokeSync.sendRtc({ kind, from: RTC_ID, ...(extra || {}) });
}

/* ===================== TV (emisor) ===================== */
let rtcTvStream = null;
const rtcTvPeers = new Map(); // id del teleprompter -> RTCPeerConnection

function updateTvShareUI() {
  const btn = document.getElementById("btn-tv-share");
  if (!btn) return;
  const on = Boolean(rtcTvStream);
  btn.classList.toggle("is-armed", on);
  btn.innerHTML = on
    ? `${icon("check")}<span>Compartiendo con teleprompter</span>`
    : `${icon("tv")}<span>Compartir con teleprompter</span>`;
}

// Al elegir qué compartir, Chrome saca la página de pantalla completa (a veces sin avisar con evento)
function tvIsFs() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function tvRestoreFullscreen() {
  const pill = document.getElementById("tv-fs-restore");
  const sync = () => { if (typeof window.updateFullscreenButtons === "function") window.updateFullscreenButtons(); };
  sync();
  if (tvIsFs()) return;
  if (typeof window.enterFullscreen === "function") window.enterFullscreen();
  setTimeout(() => {
    sync();
    if (tvIsFs()) return;
    // El navegador exige un gesto del usuario: el siguiente toque o tecla vuelve a pantalla completa
    pill?.classList.remove("hidden");
    const once = () => {
      ["click", "touchstart", "keydown"].forEach((ev) => document.removeEventListener(ev, once, true));
      pill?.classList.add("hidden");
      if (typeof window.enterFullscreen === "function") window.enterFullscreen();
      setTimeout(sync, 400);
    };
    ["click", "touchstart", "keydown"].forEach((ev) => document.addEventListener(ev, once, true));
  }, 700);
}

async function rtcTvStartShare() {
  const wasFs = tvIsFs() || window.innerHeight >= screen.height - 2; // incluye F11
  try {
    return await rtcTvStartShareInner();
  } finally {
    if (wasFs) tvRestoreFullscreen();
    else if (typeof window.updateFullscreenButtons === "function") window.updateFullscreenButtons();
  }
}

async function rtcTvStartShareInner() {
  if (rtcTvStream) return true;
  let stream = window.__rtcTestStream || null; // gancho para pruebas automáticas
  if (!stream) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return false;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 30 }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include"
      });
    } catch (e) {
      return false; // el usuario canceló o el navegador no lo permite
    }
  }
  rtcTvStream = stream;
  const vt = stream.getVideoTracks()[0];
  if (vt) {
    try { vt.contentHint = "motion"; } catch (e) {}
    vt.addEventListener("ended", rtcTvStopShare);
  }
  rtcSend("ready");
  updateTvShareUI();
  return true;
}

function rtcTvStopShare() {
  rtcTvPeers.forEach((pc) => { try { pc.close(); } catch (e) {} });
  rtcTvPeers.clear();
  if (rtcTvStream) {
    rtcTvStream.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} });
    rtcTvStream = null;
  }
  rtcSend("tv-stop");
  updateTvShareUI();
}

async function rtcTvOffer(viewerId) {
  if (!rtcTvStream) return;
  const old = rtcTvPeers.get(viewerId);
  if (old) { try { old.close(); } catch (e) {} }
  const pc = new RTCPeerConnection(RTC_CONFIG);
  rtcTvPeers.set(viewerId, pc);
  pc._pendingIce = [];
  rtcTvStream.getVideoTracks().forEach((t) => {
    const sender = pc.addTrack(t, rtcTvStream);
    try {
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = 3000000;
      params.encodings[0].maxFramerate = 24;
      sender.setParameters(params).catch(() => {});
    } catch (e) {}
  });
  pc.onicecandidate = (e) => {
    if (e.candidate) rtcSend("ice", { to: viewerId, data: e.candidate.toJSON() });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "closed") {
      if (rtcTvPeers.get(viewerId) === pc) rtcTvPeers.delete(viewerId);
      try { pc.close(); } catch (e) {}
    }
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  rtcSend("offer", { to: viewerId, data: { type: offer.type, sdp: offer.sdp } });
}

async function rtcTvOnMessage(msg) {
  if (msg.kind === "want") {
    if (rtcTvStream) rtcTvOffer(msg.from).catch(() => {});
    return;
  }
  if (msg.to !== RTC_ID) return;
  const pc = rtcTvPeers.get(msg.from);
  if (!pc) return;
  if (msg.kind === "answer") {
    await pc.setRemoteDescription(msg.data);
    const pend = pc._pendingIce || [];
    pc._pendingIce = [];
    pend.forEach((c) => pc.addIceCandidate(c).catch(() => {}));
  } else if (msg.kind === "ice") {
    if (pc.remoteDescription) pc.addIceCandidate(msg.data).catch(() => {});
    else pc._pendingIce.push(msg.data);
  } else if (msg.kind === "bye") {
    try { pc.close(); } catch (e) {}
    rtcTvPeers.delete(msg.from);
  }
}

/* ===================== Teleprompter (receptor) ===================== */
const rtcView = { pc: null, state: "idle", pendingIce: [], wantTimer: null, failTimer: null, tvId: null };

function rtcViewState() { return rtcView.state; }

function rtcViewVideo() { return document.getElementById("tp-rtc-video"); }

function rtcViewSendWant() { rtcSend("want"); }

function rtcViewStart() {
  if (rtcView.state === "connecting" || rtcView.state === "connected") return;
  rtcViewCleanup(false);
  rtcView.state = "connecting";
  rtcViewSendWant();
  rtcView.wantTimer = setInterval(rtcViewSendWant, 3000);
  rtcView.failTimer = setTimeout(() => {
    if (rtcView.state !== "connected") rtcViewFail();
  }, 9000);
}

function rtcViewCleanup(sendBye) {
  clearInterval(rtcView.wantTimer);
  clearTimeout(rtcView.failTimer);
  rtcView.wantTimer = rtcView.failTimer = null;
  if (rtcView.pc) {
    try { rtcView.pc.close(); } catch (e) {}
    rtcView.pc = null;
  }
  if (sendBye && rtcView.tvId) rtcSend("bye", { to: rtcView.tvId });
  rtcView.tvId = null;
  rtcView.pendingIce = [];
  const v = rtcViewVideo();
  if (v) { try { v.pause(); } catch (e) {} v.srcObject = null; v.classList.add("hidden"); }
}

function rtcViewStop() {
  rtcViewCleanup(true);
  rtcView.state = "idle";
}

function rtcViewFail() {
  rtcViewCleanup(true);
  rtcView.state = "failed";
}

function rtcViewResetFailure() {
  if (rtcView.state === "failed") rtcView.state = "idle";
}

async function rtcViewOnOffer(msg) {
  if (rtcView.state !== "connecting" && rtcView.state !== "connected") return;
  if (rtcView.pc) { try { rtcView.pc.close(); } catch (e) {} }
  const pc = new RTCPeerConnection(RTC_CONFIG);
  rtcView.pc = pc;
  rtcView.tvId = msg.from;
  pc.ontrack = (e) => {
    const v = rtcViewVideo();
    if (!v) return;
    v.srcObject = e.streams[0] || new MediaStream([e.track]);
    v.muted = true;
    v.classList.remove("hidden");
    v.play().catch(() => {});
  };
  pc.onicecandidate = (e) => {
    if (e.candidate) rtcSend("ice", { to: msg.from, data: e.candidate.toJSON() });
  };
  pc.onconnectionstatechange = () => {
    if (rtcView.pc !== pc) return;
    if (pc.connectionState === "connected") {
      rtcView.state = "connected";
      clearInterval(rtcView.wantTimer);
      clearTimeout(rtcView.failTimer);
    } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
      setTimeout(() => {
        if (rtcView.pc === pc && pc.connectionState !== "connected") rtcViewFail();
      }, 3000);
    }
  };
  await pc.setRemoteDescription(msg.data);
  const pend = rtcView.pendingIce;
  rtcView.pendingIce = [];
  pend.forEach((c) => pc.addIceCandidate(c).catch(() => {}));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  rtcSend("answer", { to: msg.from, data: { type: answer.type, sdp: answer.sdp } });
}

function rtcViewOnMessage(msg) {
  if (msg.kind === "ready") {
    if (rtcView.state === "connecting") rtcViewSendWant();
    return;
  }
  if (msg.kind === "tv-stop") {
    if (rtcView.state === "connecting" || rtcView.state === "connected") rtcViewFail();
    return;
  }
  if (msg.to !== RTC_ID) return;
  if (msg.kind === "offer") {
    rtcViewOnOffer(msg).catch(() => rtcViewFail());
  } else if (msg.kind === "ice") {
    if (rtcView.pc && rtcView.pc.remoteDescription) rtcView.pc.addIceCandidate(msg.data).catch(() => {});
    else rtcView.pendingIce.push(msg.data);
  }
}

/* ===================== Entrada de mensajes ===================== */
let rtcBound = false;
function initRtcMirror() {
  if (rtcBound) return;
  rtcBound = true;
  KaraokeSync.on("karaoke/rtc", (snap) => {
    const msg = snap.val();
    if (!msg || msg.from === RTC_ID) return;
    try { rtcTvOnMessage(msg); } catch (e) {}
    try { rtcViewOnMessage(msg); } catch (e) {}
  });

  const btnShare = document.getElementById("btn-tv-share");
  if (btnShare && !btnShare.dataset.bound) {
    btnShare.dataset.bound = "true";
    btnShare.addEventListener("click", async () => {
      if (rtcTvStream) { rtcTvStopShare(); return; }
      const ok = await rtcTvStartShare();
      if (!ok) {
        btnShare.querySelector("span").textContent = "No se pudo compartir. Intenta de nuevo";
        setTimeout(updateTvShareUI, 2500);
      }
    });
    updateTvShareUI();
  }
}

window.rtcViewState = rtcViewState;
window.rtcViewStart = rtcViewStart;
window.rtcViewStop = rtcViewStop;
window.rtcViewResetFailure = rtcViewResetFailure;
window.rtcTvStartShare = rtcTvStartShare;
window.initRtcMirror = initRtcMirror;

// El espejo se enlaza una vez que KaraokeSync existe (config.js se carga antes)
if (typeof KaraokeSync !== "undefined") initRtcMirror();
