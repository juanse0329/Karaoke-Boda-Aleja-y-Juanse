let tabletPendingSong = null;
let inactivityTimer = null;
const INACTIVITY_MS = 20000; // 20 segundos

const TABLET_BLOCKED_VIDEOS_KEY = "karaoke_blocked_videos_v1";
const TABLET_BLOCKED_CHANNELS_KEY = "karaoke_blocked_channels_v1";

let blockedVideosSet = new Set();
let blockedChannelsSet = new Set();
let blockedSyncBound = false;

function loadLocalBlockedSet(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map((x) => String(x).trim()).filter(Boolean) : []);
  } catch (e) {
    return new Set();
  }
}

function saveLocalBlockedSet(storageKey, setObj) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(Array.from(setObj)));
  } catch (e) {}
}

function normalizeChannelName(channelTitle) {
  return String(channelTitle || "").trim().toLowerCase();
}

function encodeChannelKey(channelTitle) {
  const norm = normalizeChannelName(channelTitle);
  if (!norm) return "";
  return encodeURIComponent(norm).replace(/\./g, "%2E");
}

function encodeVideoKey(videoId) {
  return String(videoId || "").trim().replace(/[.#$\[\]/]/g, "_");
}

blockedVideosSet = loadLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY);
blockedChannelsSet = loadLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY);

function bindBlockedListsSync() {
  if (blockedSyncBound || typeof db === "undefined") return;
  blockedSyncBound = true;

  try {
    db.ref("karaoke/blockedVideos").on("value", (snap) => {
      const val = snap.val() || {};
      const nextSet = new Set(loadLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY));
      Object.entries(val).forEach(([key, entry]) => {
        if (entry && typeof entry === "object" && entry.videoId) {
          nextSet.add(String(entry.videoId).trim());
        } else if (typeof entry === "string" && entry.trim()) {
          nextSet.add(entry.trim());
        } else if (key) {
          nextSet.add(String(key).trim());
        }
      });
      blockedVideosSet = nextSet;
      saveLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY, blockedVideosSet);
    });

    db.ref("karaoke/blockedChannels").on("value", (snap) => {
      const val = snap.val() || {};
      const nextSet = new Set(loadLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY));
      Object.entries(val).forEach(([key, entry]) => {
        if (entry && typeof entry === "object" && entry.channelTitle) {
          const norm = normalizeChannelName(entry.channelTitle);
          if (norm) nextSet.add(norm);
        } else if (typeof entry === "string" && entry.trim()) {
          nextSet.add(normalizeChannelName(entry));
        } else if (key) {
          try {
            nextSet.add(normalizeChannelName(decodeURIComponent(String(key).replace(/%2E/g, "."))));
          } catch (e) {
            nextSet.add(normalizeChannelName(String(key)));
          }
        }
      });
      blockedChannelsSet = nextSet;
      saveLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY, blockedChannelsSet);
    });
  } catch (e) {}
}

function blockVideoAndUploader(videoId, channelTitle) {
  const cleanVid = String(videoId || "").trim();
  const cleanChannel = normalizeChannelName(channelTitle);

  if (cleanVid) {
    blockedVideosSet.add(cleanVid);
    saveLocalBlockedSet(TABLET_BLOCKED_VIDEOS_KEY, blockedVideosSet);
  }

  if (cleanChannel) {
    blockedChannelsSet.add(cleanChannel);
    saveLocalBlockedSet(TABLET_BLOCKED_CHANNELS_KEY, blockedChannelsSet);
  }

  if (typeof db !== "undefined") {
    try {
      if (cleanVid) {
        const vKey = encodeVideoKey(cleanVid);
        if (vKey) {
          db.ref("karaoke/blockedVideos/" + vKey).set({
            videoId: cleanVid,
            channelTitle: channelTitle || "",
            blockedAt: Date.now()
          }).catch(() => {});
        }
      }
      if (cleanChannel) {
        const cKey = encodeChannelKey(cleanChannel);
        if (cKey) {
          db.ref("karaoke/blockedChannels/" + cKey).set({
            channelTitle: channelTitle || cleanChannel,
            normalizedChannel: cleanChannel,
            blockedAt: Date.now()
          }).catch(() => {});
        }
      }
    } catch (e) {}
  }
}

function isSongBlocked(videoId, channelTitle) {
  const cleanVid = String(videoId || "").trim();
  const cleanChannel = normalizeChannelName(channelTitle);

  if (cleanVid && blockedVideosSet.has(cleanVid)) return true;
  if (cleanChannel && blockedChannelsSet.has(cleanChannel)) return true;
  return false;
}

window.karaokeBlockVideoAndUploader = blockVideoAndUploader;
window.karaokeIsSongBlocked = isSongBlocked;

function isFullscreenActive() {
  return !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

function updateFullscreenButton() {
  const btn = document.getElementById("btn-tablet-fullscreen");
  if (!btn) return;
  if (isFullscreenActive()) {
    btn.classList.add("hidden");
  } else {
    btn.classList.remove("hidden");
  }
}

function enterFullscreen() {
  const el = document.documentElement || document.body;
  if (!isFullscreenActive()) {
    if (el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    } else if (el.webkitRequestFullscreen) {
      el.webkitRequestFullscreen();
    } else if (el.msRequestFullscreen) {
      el.msRequestFullscreen();
    }
  }
}

function goToSearchView() {
  document.getElementById("tablet-idle")?.classList.add("hidden");
  document.getElementById("tablet-active")?.classList.remove("hidden");
  resetGuestSearch();
  resetInactivityTimer();
  updateFullscreenButton();
}

function goToHomeView() {
  clearTimeout(inactivityTimer);
  document.getElementById("tablet-active")?.classList.add("hidden");
  document.getElementById("tablet-idle")?.classList.remove("hidden");
  resetGuestSearch();
  updateFullscreenButton();
}

function initGuest() {
  bindBlockedListsSync();

  const btnGoSearch = document.getElementById("btn-tablet-go-search");
  const btnFullscreen = document.getElementById("btn-tablet-fullscreen");
  const btnBackHome = document.getElementById("btn-tablet-back-home");
  const activeScreen = document.getElementById("tablet-active");

  if (btnGoSearch) {
    btnGoSearch.addEventListener("click", goToSearchView);
  }
  if (btnFullscreen) {
    btnFullscreen.addEventListener("click", enterFullscreen);
  }
  if (btnBackHome) {
    btnBackHome.addEventListener("click", goToHomeView);
  }

  ["fullscreenchange", "webkitfullscreenchange", "mozfullscreenchange", "MSFullscreenChange"].forEach((evt) => {
    document.addEventListener(evt, updateFullscreenButton);
  });
  updateFullscreenButton();

  ["click", "touchstart", "keypress"].forEach((evt) => {
    if (activeScreen) activeScreen.addEventListener(evt, resetInactivityTimer);
  });

  const btnSearch = document.getElementById("btn-search");
  if (btnSearch) btnSearch.addEventListener("click", searchYouTube);
  const searchInput = document.getElementById("search-input");
  if (searchInput) {
    searchInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") searchYouTube();
    });
  }

  if (typeof db === "undefined") return;

  db.ref("karaoke/queue").on("value", (snap) => {
    const data = snap.val() || {};
    const items = Object.values(data).sort((a, b) => (a.order || 0) - (b.order || 0));
    const countEl = document.getElementById("guest-queue-count");
    if (countEl) countEl.innerText = items.length;
    const container = document.getElementById("guest-queue-list");
    if (container) {
      container.innerHTML = items.length
        ? items.map((item, idx) => `
            <div class="queue-item">
              <div class="result-info">
                <div class="result-title">${idx + 1}. ${item.title}</div>
                <div class="result-meta">Canta: <strong>${item.singer}</strong></div>
              </div>
            </div>`).join("")
        : "<p class='guest-text-large' style='color:#666;'>Aún no hay canciones en la fila. ¡Sé el primero!</p>";
    }
  });
}

function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    goToHomeView();
  }, INACTIVITY_MS);
}

function switchGuestTab(tab) {
  document.getElementById("tab-search-btn")?.classList.toggle("active", tab === "search");
  document.getElementById("tab-queue-btn")?.classList.toggle("active", tab === "queue");
  document.getElementById("guest-tab-search")?.classList.toggle("hidden", tab !== "search");
  document.getElementById("guest-tab-queue")?.classList.toggle("hidden", tab !== "queue");
}

function escapeJsAttr(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, "&quot;");
}

async function searchYouTube() {
  bindBlockedListsSync();

  const inputEl = document.getElementById("search-input");
  const q = (inputEl?.value || "").trim();
  if (!q) return;
  const resultsDiv = document.getElementById("search-results");
  document.getElementById("search-hint")?.classList.add("hidden");
  resultsDiv?.classList.remove("hidden");
  if (resultsDiv) resultsDiv.innerHTML = "<p class='guest-text-large' style='padding:12px 0;'>Buscando versiones de karaoke...</p>";

  try {
    const query = encodeURIComponent(q + " karaoke");
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=15&q=${query}&key=${YOUTUBE_API_KEY}`;
    const res = await fetch(url);
    const json = await res.json();

    if (!json.items || !json.items.length) {
      if (resultsDiv) resultsDiv.innerHTML = "<p class='guest-text-large'>No se encontraron resultados. Intenta con otro término.</p>";
      return;
    }

    const filteredItems = json.items.filter((item) => {
      const vid = item?.id?.videoId;
      const channel = item?.snippet?.channelTitle || "";
      return vid && !isSongBlocked(vid, channel);
    });

    if (!filteredItems.length) {
      if (resultsDiv) {
        resultsDiv.innerHTML = "<p class='guest-text-large'>Los resultados encontrados pertenecen a canales o videos bloqueados por reproducción. Intenta con otra búsqueda.</p>";
      }
      return;
    }

    if (resultsDiv) {
      resultsDiv.innerHTML = filteredItems.slice(0, 8).map((item) => {
        const vid = item.id.videoId;
        const rawTitle = item.snippet.title || "";
        const displayTitle = rawTitle.replace(/'/g, "").replace(/"/g, "");
        const thumb = (item.snippet.thumbnails.high || item.snippet.thumbnails.medium || item.snippet.thumbnails.default).url;
        const channel = item.snippet.channelTitle || "";

        const safeVid = escapeJsAttr(vid);
        const safeTitle = escapeJsAttr(displayTitle);
        const safeThumb = escapeJsAttr(thumb);
        const safeChannel = escapeJsAttr(channel);

        return `
          <div class="result-item">
            <img src="${thumb}" alt="">
            <div class="result-info">
              <div class="result-title">${displayTitle}</div>
              <div class="result-meta">${channel}</div>
            </div>
            <button type="button" class="btn-primary btn-large-action" onclick="selectSong('${safeVid}', '${safeTitle}', '${safeThumb}', '${safeChannel}')">Elegir</button>
          </div>`;
      }).join("");
    }
  } catch (err) {
    if (resultsDiv) resultsDiv.innerHTML = "<p class='guest-text-large' style='color:#a85555;'>Error buscando en YouTube. Revisa tu API Key.</p>";
  }
}

function selectSong(videoId, title, thumb, channelTitle = "") {
  if (isSongBlocked(videoId, channelTitle)) {
    alert("Este video o canal está bloqueado porque no permite reproducción en pantalla.");
    return;
  }
  tabletPendingSong = { videoId, title, thumb, channelTitle };
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  document.getElementById("confirm-thumb").src = thumb;
  document.getElementById("confirm-title").innerText = title;
  document.getElementById("confirm-card")?.classList.remove("hidden");
}

function cancelSelection() {
  tabletPendingSong = null;
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
  document.getElementById("search-results")?.classList.remove("hidden");
}

function confirmSong() {
  if (!tabletPendingSong) return;
  const singer = (document.getElementById("guest-name")?.value || "").trim() || "Invitado";
  const now = Date.now();
  const songToAssign = { ...tabletPendingSong };

  db.ref("karaoke/queue").push({
    ...songToAssign,
    singer,
    order: now,
    createdAt: now
  });

  db.ref("karaoke/queue").once("value").then((snap) => {
    const count = snap.val() ? Object.keys(snap.val()).length : 1;
    document.getElementById("guest-search-panel")?.classList.add("hidden");
    document.getElementById("confirm-card")?.classList.add("hidden");
    document.getElementById("added-summary").innerHTML =
      `<strong>${songToAssign.title}</strong> quedó asignada para <strong>${singer}</strong>.<br>Hay <strong>${count}</strong> canción(es) en la cola.`;
    document.getElementById("added-card")?.classList.remove("hidden");
    tabletPendingSong = null;
  });
}

function resetGuestSearch() {
  tabletPendingSong = null;
  const si = document.getElementById("search-input");
  const gn = document.getElementById("guest-name");
  if (si) {
    si.value = "";
    si.disabled = false;
  }
  if (gn) gn.value = "";
  const sr = document.getElementById("search-results");
  if (sr) {
    sr.innerHTML = "";
    sr.classList.remove("hidden");
  }
  document.getElementById("search-hint")?.classList.remove("hidden");
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
  switchGuestTab("search");
}

function tabletStartCurrentSong() {
  if (typeof db === "undefined") return;
  db.ref("karaoke/current").once("value").then((curSnap) => {
    if (curSnap.val()) {
      db.ref("karaoke/command").set({ action: "play", value: null, ts: Date.now() });
      return;
    }
    db.ref("karaoke/queue").once("value").then((qSnap) => {
      const data = qSnap.val();
      if (!data) return;
      const entries = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
      const [firstKey, nextSong] = entries[0];
      db.ref("karaoke/current").set(nextSong);
      db.ref("karaoke/queue/" + firstKey).remove();
      db.ref("karaoke/command").set({ action: "play", value: null, ts: Date.now() });
    });
  });
}
