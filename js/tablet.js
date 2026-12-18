let tabletPendingSong = null;
let inactivityTimer = null;
const INACTIVITY_MS = 20000;
let activeKeyIndex = 0;

const BLOCKED_VIDEOS_KEY = "karaoke_blocked_videos_v1";
const BLOCKED_CHANNELS_KEY = "karaoke_blocked_channels_v1";
const LOCAL_CATALOG_CACHE_KEY = "karaoke_local_catalog_v1";
const SEARCH_CACHE_KEY = "karaoke_search_cache_v1";

let blockedVideosSet = new Set();
let blockedChannelsSet = new Set();

function loadSet(key) {
  try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch (e) { return new Set(); }
}
function saveSet(key, setObj) {
  try { localStorage.setItem(key, JSON.stringify([...setObj])); } catch (e) {}
}

blockedVideosSet = loadSet(BLOCKED_VIDEOS_KEY);
blockedChannelsSet = loadSet(BLOCKED_CHANNELS_KEY);

window.karaokeBlockVideoAndUploader = function (videoId, channelTitle) {
  if (videoId) blockedVideosSet.add(String(videoId).trim());
  if (channelTitle) blockedChannelsSet.add(String(channelTitle).trim().toLowerCase());
  saveSet(BLOCKED_VIDEOS_KEY, blockedVideosSet);
  saveSet(BLOCKED_CHANNELS_KEY, blockedChannelsSet);
};

window.karaokeIsSongBlocked = function (videoId, channelTitle) {
  return (
    (videoId && blockedVideosSet.has(String(videoId).trim())) ||
    (channelTitle && blockedChannelsSet.has(String(channelTitle).trim().toLowerCase()))
  );
};

async function fetchLocalCatalogMatches(queryText) {
  const q = queryText.toLowerCase();
  let catalog = loadCache(LOCAL_CATALOG_CACHE_KEY);

  if (!catalog && typeof LOCAL_LIBRARY_CONFIG !== "undefined") {
    try {
      const res = await fetch(LOCAL_LIBRARY_CONFIG.catalogEndpoint, { cache: "no-store" });
      if (res.ok) {
        catalog = await res.json();
        saveCache(LOCAL_CATALOG_CACHE_KEY, catalog);
      }
    } catch (e) {}
  }

  if (!Array.isArray(catalog)) return [];
  return catalog
    .filter((item) => `${item.title || ""} ${item.artist || ""}`.toLowerCase().includes(q))
    .slice(0, 5)
    .map((item) => ({
      source: "local",
      videoId: "",
      localUrl: item.url || `${LOCAL_LIBRARY_CONFIG.baseUrl}/videos/${encodeURIComponent(item.file)}`,
      title: item.title || item.file,
      channelTitle: "Librería Local (PC TV)",
      thumb: "Ilustraciones/Aleja Microfono.webp"
    }));
}

async function searchYouTubeWithRotation(queryText) {
  const keys = (Array.isArray(YOUTUBE_API_KEYS) ? YOUTUBE_API_KEYS : [YOUTUBE_API_KEY])
    .filter((k) => k && !String(k).startsWith("TU_"));

  if (!keys.length) throw new Error("NO_KEYS");

  const query = encodeURIComponent(`${queryText} karaoke`);
  for (let offset = 0; offset < keys.length; offset++) {
    const idx = (activeKeyIndex + offset) % keys.length;
    const key = keys[idx];
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12&q=${query}&key=${key}`;
    const res = await fetch(url);
    const json = await res.json();

    if (res.ok && Array.isArray(json.items)) {
      activeKeyIndex = idx;
      return json.items
        .filter((it) => it?.id?.videoId && !window.karaokeIsSongBlocked(it.id.videoId, it.snippet?.channelTitle))
        .slice(0, 8)
        .map((it) => ({
          source: "youtube",
          videoId: it.id.videoId,
          localUrl: "",
          title: (it.snippet.title || "").replace(/['"]/g, ""),
          channelTitle: it.snippet.channelTitle || "YouTube",
          thumb: (it.snippet.thumbnails?.high || it.snippet.thumbnails?.medium || it.snippet.thumbnails?.default)?.url || ""
        }));
    }

    const reason = json?.error?.errors?.[0]?.reason || "";
    const isQuota = res.status === 403 || res.status === 429 || reason.includes("quota");
    if (!isQuota) throw new Error(reason || "API_ERROR");
  }

  throw new Error("QUOTA_EXHAUSTED");
}

async function searchYouTube() {
  const q = (document.getElementById("search-input")?.value || "").trim();
  if (!q) return;

  const resultsDiv = document.getElementById("search-results");
  const fallbackBox = document.getElementById("tablet-quota-fallback");
  document.getElementById("search-hint")?.classList.add("hidden");
  fallbackBox?.classList.add("hidden");
  resultsDiv?.classList.remove("hidden");
  if (resultsDiv) resultsDiv.innerHTML = "<p style='padding:12px 0;'>Buscando en librería local y YouTube...</p>";

  let localMatches = [];
  try {
    localMatches = await fetchLocalCatalogMatches(q);
  } catch (e) {
    localMatches = [];
  }

  let ytMatches = [];
  let quotaExhausted = false;
  let errorMsg = "";

  try {
    ytMatches = await searchYouTubeWithRotation(q);
    saveCache(`${SEARCH_CACHE_KEY}:${q.toLowerCase()}`, ytMatches);
  } catch (err) {
    errorMsg = err?.message || "ERROR";
    const cached = loadCache(`${SEARCH_CACHE_KEY}:${q.toLowerCase()}`);
    if (Array.isArray(cached) && cached.length) {
      ytMatches = cached;
    }
    if (errorMsg === "QUOTA_EXHAUSTED" || errorMsg === "NO_KEYS") {
      quotaExhausted = true;
    }
  }

  if (quotaExhausted) fallbackBox?.classList.remove("hidden");

  const combined = [...localMatches, ...ytMatches];
  if (!combined.length) {
    if (resultsDiv) {
      resultsDiv.innerHTML = `<p>No se encontraron resultados (${errorMsg || "sin respuesta"}). Puedes usar el enlace manual de YouTube.</p>`;
    }
    return;
  }

  window.__lastSearchItems = combined;
  if (resultsDiv) {
    resultsDiv.innerHTML = combined.map((item, i) => `
      <div class="result-item">
        <img src="${item.thumb}" alt="">
        <div class="result-info">
          <div class="result-title">${item.title}</div>
          <div class="result-meta">${item.channelTitle}</div>
        </div>
        <button type="button" class="btn-primary" onclick="selectSongByIndex(${i})">Elegir</button>
      </div>`).join("");
  }
}

function selectSongByIndex(index) {
  const item = (window.__lastSearchItems || [])[index];
  if (!item) return;
  tabletPendingSong = item;
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  document.getElementById("confirm-thumb").src = item.thumb;
  document.getElementById("confirm-title").innerText = item.title;
  document.getElementById("confirm-card")?.classList.remove("hidden");
}

function tabletAddManualLink() {
  const url = (document.getElementById("tablet-manual-url")?.value || "").trim();
  const title = (document.getElementById("tablet-manual-title")?.value || "").trim() || "Canción manual";
  const match = url.match(/(?:v=|youtu\.be\/|embed\/)([a-zA-Z0-9_-]{11})/);
  if (!match) return alert("Pega un enlace válido de YouTube.");
  tabletPendingSong = {
    source: "youtube",
    videoId: match[1],
    localUrl: "",
    title,
    channelTitle: "Link manual",
    thumb: `https://img.youtube.com/vi/${match[1]}/mqdefault.jpg`
  };
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  document.getElementById("confirm-thumb").src = tabletPendingSong.thumb;
  document.getElementById("confirm-title").innerText = tabletPendingSong.title;
  document.getElementById("confirm-card")?.classList.remove("hidden");
}

function cancelSelection() {
  tabletPendingSong = null;
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
}

function confirmSong() {
  if (!tabletPendingSong) return;
  const singer = (document.getElementById("guest-name")?.value || "").trim() || "Invitado";
  const now = Date.now();
  const songToAssign = { ...tabletPendingSong, singer, order: now, createdAt: now };

  db.ref("karaoke/queue").push(songToAssign).catch(() => {});
  const localQueue = loadCache("karaoke_queue_cache") || [];
  localQueue.push(songToAssign);
  saveCache("karaoke_queue_cache", localQueue);

  document.getElementById("guest-search-panel")?.classList.add("hidden");
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-summary").innerHTML = `<strong>${songToAssign.title}</strong> asignada para <strong>${singer}</strong>.`;
  document.getElementById("added-card")?.classList.remove("hidden");
  tabletPendingSong = null;
}

function resetGuestSearch() {
  tabletPendingSong = null;
  const si = document.getElementById("search-input");
  const gn = document.getElementById("guest-name");
  if (si) si.value = "";
  if (gn) gn.value = "";
  const sr = document.getElementById("search-results");
  if (sr) sr.innerHTML = "";
  document.getElementById("search-hint")?.classList.remove("hidden");
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
  switchGuestTab("search");
}

function switchGuestTab(tab) {
  document.getElementById("tab-search-btn")?.classList.toggle("active", tab === "search");
  document.getElementById("tab-queue-btn")?.classList.toggle("active", tab === "queue");
  document.getElementById("guest-tab-search")?.classList.toggle("hidden", tab !== "search");
  document.getElementById("guest-tab-queue")?.classList.toggle("hidden", tab !== "queue");
}

function goToSearchView() {
  document.getElementById("tablet-idle")?.classList.add("hidden");
  document.getElementById("tablet-active")?.classList.remove("hidden");
  resetGuestSearch();
  resetInactivityTimer();
}

function goToHomeView() {
  clearTimeout(inactivityTimer);
  document.getElementById("tablet-active")?.classList.add("hidden");
  document.getElementById("tablet-idle")?.classList.remove("hidden");
  resetGuestSearch();
}

function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(goToHomeView, INACTIVITY_MS);
}

function renderGuestQueue(items) {
  document.getElementById("guest-queue-count").innerText = items.length;
  const container = document.getElementById("guest-queue-list");
  if (!container) return;
  container.innerHTML = items.length
    ? items.map((item, idx) => `<div class="queue-item"><div class="result-info"><div class="result-title">${idx + 1}. ${item.title}</div><div class="result-meta">Canta: <strong>${item.singer}</strong></div></div></div>`).join("")
    : "<p style='color:#666;'>Aún no hay canciones en la fila.</p>";
}

function initGuest() {
  const btnGo = document.getElementById("btn-tablet-go-search");
  if (btnGo && !btnGo.dataset.bound) {
    btnGo.dataset.bound = "true";
    btnGo.addEventListener("click", goToSearchView);
  }
  const btnBack = document.getElementById("btn-tablet-back-home");
  if (btnBack && !btnBack.dataset.bound) {
    btnBack.dataset.bound = "true";
    btnBack.addEventListener("click", goToHomeView);
  }
  const btnSearch = document.getElementById("btn-search");
  if (btnSearch && !btnSearch.dataset.bound) {
    btnSearch.dataset.bound = "true";
    btnSearch.addEventListener("click", searchYouTube);
  }
  const searchInput = document.getElementById("search-input");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        searchYouTube();
      }
    });
  }
  document.getElementById("tablet-active")?.addEventListener("click", resetInactivityTimer);

  const cached = loadCache("karaoke_queue_cache");
  if (Array.isArray(cached)) renderGuestQueue(cached);

  db.ref("karaoke/queue").on("value", (snap) => {
    const items = Object.values(snap.val() || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
    saveCache("karaoke_queue_cache", items);
    renderGuestQueue(items);
  });
}

function tabletStartCurrentSong() {
  db.ref("karaoke/current").once("value").then((curSnap) => {
    if (curSnap.val()) {
      db.ref("karaoke/command").set({ action: "play", value: null, ts: Date.now() });
      return;
    }
    db.ref("karaoke/queue").once("value").then((qSnap) => {
      const data = qSnap.val();
      if (!data) return;
      const [firstKey, nextSong] = Object.entries(data).sort((a, b) => (a[1].order || 0) - (b[1].order || 0))[0];
      db.ref("karaoke/current").set(nextSong);
      db.ref("karaoke/queue/" + firstKey).remove();
      db.ref("karaoke/command").set({ action: "play", value: null, ts: Date.now() });
    });
  });
}
