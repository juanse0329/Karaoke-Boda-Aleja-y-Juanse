let tabletPendingSong = null;
let inactivityTimer = null;
const INACTIVITY_MS = 20000;
const LOCAL_CATALOG_CACHE_KEY = "karaoke_local_catalog_cache_v1";
let localCatalogCache = (() => {
  try {
    const raw = localStorage.getItem(LOCAL_CATALOG_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
})();
let localCatalogFetchPromise = null;
let currentSyncStatus = KaraokeSync.getStatus();
let latestQueueData = {};
let latestCurrentSong = null;

function refreshLocalCatalogInBackground() {
  if (localCatalogFetchPromise) return localCatalogFetchPromise;
  localCatalogFetchPromise = KaraokeSync.fetchLocalCatalog()
    .then((items) => {
      if (Array.isArray(items) && items.length) {
        localCatalogCache = items;
        try {
          localStorage.setItem(LOCAL_CATALOG_CACHE_KEY, JSON.stringify(items));
        } catch (e) {}
      }
      return localCatalogCache;
    })
    .catch(() => localCatalogCache)
    .finally(() => {
      localCatalogFetchPromise = null;
    });
  return localCatalogFetchPromise;
}

// Bloqueo de videos y de canales: si un video de un canal no permite reproducción externa,
// casi todos los de ese canal tampoco, así que se bloquea el canal completo.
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
  return String(videoId || "").trim().replace(/[.#$\[\]]/g, "_");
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
        if (entry && typeof entry === "object" && entry.videoId) nextSet.add(String(entry.videoId).trim());
        else if (typeof entry === "string" && entry.trim()) nextSet.add(entry.trim());
        else if (key) nextSet.add(String(key).trim());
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

  const st = KaraokeSync.getStatus();
  if (typeof db !== "undefined" && st.wanOnline && st.manualMode !== "lan") {
    try {
      if (cleanVid) {
        const vKey = encodeVideoKey(cleanVid);
        if (vKey) db.ref("karaoke/blockedVideos/" + vKey).set({ videoId: cleanVid, channelTitle: channelTitle || "", blockedAt: Date.now() }).catch(() => {});
      }
      if (cleanChannel) {
        const cKey = encodeChannelKey(cleanChannel);
        if (cKey) db.ref("karaoke/blockedChannels/" + cKey).set({ channelTitle: channelTitle || cleanChannel, normalizedChannel: cleanChannel, blockedAt: Date.now() }).catch(() => {});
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

function goToSearchView() {
  document.getElementById("tablet-idle")?.classList.add("hidden");
  document.getElementById("tablet-active")?.classList.remove("hidden");
  resetGuestSearch();
  resetInactivityTimer();
  if (window.updateFullscreenButtons) window.updateFullscreenButtons();
  refreshLocalCatalogInBackground();
  loadYtCatalog();
}

function goToHomeView() {
  clearTimeout(inactivityTimer);
  document.getElementById("tablet-active")?.classList.add("hidden");
  document.getElementById("tablet-idle")?.classList.remove("hidden");
  resetGuestSearch();
  if (window.updateFullscreenButtons) window.updateFullscreenButtons();
}

function renderGuestQueue(data) {
  const items = Object.values(data || {}).sort((a, b) => (a.order || 0) - (b.order || 0));
  const countEl = document.getElementById("guest-queue-count");
  if (countEl) countEl.innerText = items.length;
  const container = document.getElementById("guest-queue-list");
  if (!container) return;

  if (!items.length) {
    container.innerHTML = "<p class='guest-text-large' style='color:#383B33;'>Aún no hay canciones en la fila. ¡Sé el primero!</p>";
    return;
  }

  const isYtOffline = !currentSyncStatus.wanOnline;
  container.innerHTML = items.map((item, idx) => {
    const isLocal = item.source === "local" || String(item.videoId || "").startsWith("local_");
    const offlineBadge = (!isLocal && isYtOffline)
      ? `<span class="offline-pill" style="display:inline-block; margin-top:4px; padding:2px 8px; border-radius:999px; background:#EFE6E0; color:#6E5648; font-size:0.78rem; font-weight:600;">Sin conexión (se conserva en cola)</span>`
      : "";
    return `
      <div class="queue-item">
        <div class="result-info">
          <div class="result-title">${idx + 1}. ${escapeHtml(item.title)}</div>
          <div class="result-meta">Canta: <strong>${escapeHtml(item.singer)}</strong> ${isLocal ? "• Local PC" : "• YouTube"}</div>
          ${offlineBadge}
        </div>
      </div>`;
  }).join("");
}

let guestListenersBound = false;

function renderTabletReadyBanner() {
  const textEl = document.getElementById("tablet-ready-text");
  if (!textEl) return;
  textEl.innerText = latestCurrentSong
    ? `Lista para cantar: ${latestCurrentSong.singer || "Invitado"} — ${latestCurrentSong.title || ""}. Inicia la canción en la TV`
    : "¿Listos para cantar? Inicia la canción en la TV";
}

function initGuest() {
  bindBlockedListsSync();
  refreshLocalCatalogInBackground();

  const btnGoSearch = document.getElementById("btn-tablet-go-search");
  const btnBackHome = document.getElementById("btn-tablet-back-home");
  const activeScreen = document.getElementById("tablet-active");
  const btnSearch = document.getElementById("btn-search");
  const searchInput = document.getElementById("search-input");

  if (btnGoSearch && !btnGoSearch.dataset.bound) {
    btnGoSearch.dataset.bound = "true";
    btnGoSearch.addEventListener("click", goToSearchView);
  }
  if (btnBackHome && !btnBackHome.dataset.bound) {
    btnBackHome.dataset.bound = "true";
    btnBackHome.addEventListener("click", goToHomeView);
  }
  if (activeScreen && !activeScreen.dataset.bound) {
    activeScreen.dataset.bound = "true";
    ["click", "touchstart", "keypress"].forEach((evt) => {
      activeScreen.addEventListener(evt, resetInactivityTimer);
    });
  }
  if (btnSearch && !btnSearch.dataset.bound) {
    btnSearch.dataset.bound = "true";
    btnSearch.addEventListener("click", searchYouTube);
  }
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") searchYouTube();
    });
    // Si se borra el texto y no hay resultados, el bloque vuelve al centro
    searchInput.addEventListener("input", () => {
      const results = document.getElementById("search-results");
      if (!searchInput.value.trim() && (!results || !results.children.length)) {
        document.getElementById("search-hint")?.classList.remove("hidden");
        setSearchIdle(true);
      }
    });
  }

  // Los listeners de datos se registran una sola vez, aunque se cambie de vista varias veces
  if (guestListenersBound) {
    renderGuestQueue(latestQueueData);
    renderTabletReadyBanner();
    return;
  }
  guestListenersBound = true;

  KaraokeSync.on("karaoke/current", (snap) => {
    latestCurrentSong = snap.val() || null;
    renderTabletReadyBanner();
  });

  KaraokeSync.on("karaoke/queue", (snap) => {
    latestQueueData = snap.val() || {};
    renderGuestQueue(latestQueueData);
  });

  KaraokeSync.on("karaoke/syncStatus", (snap) => {
    currentSyncStatus = snap.val() || KaraokeSync.getStatus();
    renderGuestQueue(latestQueueData);
    const badge = document.getElementById("tablet-mode-badge");
    if (badge) {
      if (currentSyncStatus.soloLocalManual) badge.innerText = "Emergencia: Solo librería local";
      else if (!currentSyncStatus.wanOnline) badge.innerText = "Sin internet — Solo librería local";
      else badge.innerText = "Híbrido: Local primero + YouTube";
    }
    refreshLocalCatalogInBackground();
  });
}

function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    goToHomeView();
  }, INACTIVITY_MS);
}

// Estado "reposo" del buscador: bloque centrado. Al buscar sube y deja espacio a los resultados.
function setSearchIdle(idle) {
  document.getElementById("guest-main-block")?.classList.toggle("search-idle", Boolean(idle));
}

// El bloque (aviso, pestañas y buscador) va centrado solo si no hay nada más que mostrar
function refreshSearchIdle() {
  const searchTab = !document.getElementById("guest-tab-search")?.classList.contains("hidden");
  const input = document.getElementById("search-input");
  const results = document.getElementById("search-results");
  const hidden = (id) => document.getElementById(id)?.classList.contains("hidden") !== false;
  const idle = searchTab && !(input && input.value.trim()) && !(results && results.children.length) &&
    hidden("confirm-card") && hidden("added-card");
  setSearchIdle(idle);
}

function switchGuestTab(tab) {
  document.getElementById("tab-search-btn")?.classList.toggle("active", tab === "search");
  document.getElementById("tab-queue-btn")?.classList.toggle("active", tab === "queue");
  document.getElementById("guest-tab-search")?.classList.toggle("hidden", tab !== "search");
  document.getElementById("guest-tab-queue")?.classList.toggle("hidden", tab !== "queue");
  refreshSearchIdle();
}

let currentSearchResults = [];

// Mensaje de búsqueda sin resultados, con Haru tapándose los ojos
function noResultsHtml(message) {
  return `<div class="no-results"><img src="Ilustraciones/Haru Tapandose.webp" alt=""><p class="guest-text-large">${message}</p></div>`;
}

function renderSearchResults(resultsDiv, items) {
  if (!resultsDiv) return;
  currentSearchResults = items.map((item, idx) => {
    const vid = item.videoId || item.id || `local_${idx}_${Date.now()}`;
    const rawTitle = String(item.title || item.file || "").trim();
    const artist = String(item.artist || "").trim();
    const source = item.source === "local" ? "local" : "youtube";
    const thumb = item.thumb || "icons/icon-192.png";
    const channel = item.channelTitle || (source === "local" ? "Librería Local PC" : "");
    const localUrl = String(item.localUrl || item.url || "").replace(/^http:\/\//i, "https://");
    const rawLow = rawTitle.toLowerCase();
    const artistLow = artist.toLowerCase();
    const localFullLabel = artist && rawLow !== artistLow && !rawLow.includes(artistLow)
      ? `${rawTitle} - ${artist}`
      : rawTitle;
    return {
      videoId: vid,
      title: source === "local" ? localFullLabel : rawTitle,
      artist,
      thumb,
      channelTitle: channel,
      source,
      localUrl,
      file: item.file || ""
    };
  });

  resultsDiv.innerHTML = currentSearchResults.map((r, idx) => {
    const isLocal = r.source === "local";
    const tag = `<span class="src-tag">${icon(isLocal ? "laptop" : "globe")}${isLocal ? "Local PC" : "YouTube"}</span>`;
    const sub = isLocal
      ? (r.artist && !r.title.toLowerCase().includes(r.artist.toLowerCase()) ? r.artist : "")
      : r.channelTitle;
    const metaLabel = `${tag}${sub ? `<span class="result-sub">${escapeHtml(sub)}</span>` : ""}`;
    return `
      <div class="result-item">
        <img src="${escapeHtml(r.thumb)}" alt="" onerror="this.onerror=null;this.src='icons/icon-192.png';">
        <div class="result-info">
          <div class="result-title${isLocal ? " is-local" : ""}">${escapeHtml(r.title)}</div>
          <div class="result-meta">${metaLabel}</div>
        </div>
        <button type="button" class="btn-primary btn-large-action" onclick="selectSongByIndex(${idx})">Elegir</button>
      </div>`;
  }).join("");
}

window.selectSongByIndex = function (idx) {
  const obj = currentSearchResults[idx];
  if (!obj) return;
  selectSong(obj.videoId, obj.title, obj.thumb, obj.channelTitle, obj);
};

function filterLocalCatalog(catalog, qNorm, tokens) {
  return (catalog || [])
    .filter((it) => {
      const hay = (window.normalizeMediaText || ((s) => String(s || "").toLowerCase()))(
        `${it.artist || ""} ${it.title || ""} ${it.file || ""}`
      );
      return hay.includes(qNorm) || tokens.every((tok) => hay.includes(tok));
    })
    .map((it) => ({
      ...it,
      source: "local",
      localUrl: String(it.url || it.localUrl || "").replace(/^http:\/\//i, "https://")
    }));
}

// ---------------------------------------------------------------------------
// Búsqueda: primero lo que no gasta cuota (librería del PC, catálogo de YouTube armado
// con tools/armar-catalogo.mjs y búsquedas ya hechas). La API de YouTube (100 búsquedas
// al día) solo se usa si no hay nada local, o si el invitado toca "Buscar en YouTube".
// ---------------------------------------------------------------------------
const YT_CATALOG_URL = "catalogo-youtube.json";
const YT_CACHE_KEY = "karaoke_yt_search_cache_v1";
const YT_CACHE_MAX = 500;            // búsquedas guardadas por dispositivo
const YT_CACHE_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_RESULTS_PER_SOURCE = 8;

let ytCatalog = [];                  // [{ v, t, c }]
let ytCatalogPromise = null;

function loadYtCatalog() {
  if (ytCatalog.length) return Promise.resolve(ytCatalog);
  if (ytCatalogPromise) return ytCatalogPromise;
  ytCatalogPromise = fetch(YT_CATALOG_URL, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : { videos: [] }))
    .then((data) => {
      const list = Array.isArray(data) ? data : (Array.isArray(data.videos) ? data.videos : []);
      const normFn = window.normalizeMediaText;
      ytCatalog = list
        .filter((x) => x && x.v && x.t)
        .map((x) => ({ v: x.v, t: x.t, c: x.c || "", n: normFn(`${x.t} ${x.c || ""}`) }));
      return ytCatalog;
    })
    .catch(() => ytCatalog)
    .finally(() => { ytCatalogPromise = null; });
  return ytCatalogPromise;
}

// ---- Caché de búsquedas de YouTube (por dispositivo + compartido en Firebase) ----
function readYtCache() {
  try {
    const raw = localStorage.getItem(YT_CACHE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" ? obj : {};
  } catch (e) { return {}; }
}

function writeYtCache(obj) {
  const keys = Object.keys(obj);
  if (keys.length > YT_CACHE_MAX) {
    keys.sort((a, b) => (obj[a].ts || 0) - (obj[b].ts || 0))
      .slice(0, keys.length - YT_CACHE_MAX)
      .forEach((k) => delete obj[k]);
  }
  try { localStorage.setItem(YT_CACHE_KEY, JSON.stringify(obj)); } catch (e) {}
}

function ytCacheKey(qNorm) {
  // Firebase no acepta . # $ [ ] / en las llaves
  return qNorm.replace(/[.#$\[\]\/]/g, "_").slice(0, 100);
}

function hasSharedCache() {
  return typeof HAS_FIREBASE !== "undefined" && HAS_FIREBASE &&
    typeof db !== "undefined" && KaraokeSync.getStatus().manualMode !== "lan";
}

async function getCachedYt(qNorm) {
  const key = ytCacheKey(qNorm);
  const local = readYtCache()[key];
  if (local && Date.now() - (local.ts || 0) < YT_CACHE_TTL_MS) return local.items;
  if (!hasSharedCache()) return null;
  try {
    const snap = await Promise.race([
      db.ref(`karaoke/ytCache/${key}`).once("value"),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 1500))
    ]);
    const val = snap && snap.val();
    if (val && Array.isArray(val.items) && Date.now() - (val.ts || 0) < YT_CACHE_TTL_MS) {
      const all = readYtCache();
      all[key] = val;
      writeYtCache(all);
      return val.items;
    }
  } catch (e) {}
  return null;
}

function saveCachedYt(qNorm, items) {
  const key = ytCacheKey(qNorm);
  const entry = { ts: Date.now(), items };
  const all = readYtCache();
  all[key] = entry;
  writeYtCache(all);
  if (hasSharedCache()) db.ref(`karaoke/ytCache/${key}`).set(entry).catch(() => {});
}

// Todo lo que ya salió en búsquedas anteriores también se puede encontrar sin gastar cuota
function cachedYtPool() {
  const pool = [];
  Object.values(readYtCache()).forEach((e) => (e.items || []).forEach((x) => pool.push(x)));
  return pool;
}

function toYtResult(x) {
  return {
    videoId: x.v,
    title: x.t,
    thumb: `https://i.ytimg.com/vi/${x.v}/mqdefault.jpg`,
    channelTitle: x.c || "",
    source: "youtube"
  };
}

function matchYtLocal(qNorm, tokens, excludeIds) {
  const normFn = window.normalizeMediaText;
  const seen = new Set(excludeIds);
  const exact = [];
  const loose = [];
  const consider = (x) => {
    if (!x || !x.v || seen.has(x.v) || isSongBlocked(x.v, x.c)) return;
    const hay = x.n || normFn(`${x.t} ${x.c || ""}`);
    if (hay.includes(qNorm)) { seen.add(x.v); exact.push(x); }
    else if (tokens.every((tok) => hay.includes(tok))) { seen.add(x.v); loose.push(x); }
  };
  cachedYtPool().forEach(consider);
  ytCatalog.forEach(consider);
  return [...exact, ...loose].slice(0, MAX_RESULTS_PER_SOURCE).map(toYtResult);
}

async function fetchYtApi(q) {
  const query = encodeURIComponent(q + " karaoke");
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=15&q=${query}&key=${YOUTUBE_API_KEY}`;
  const res = await fetch(url);
  const json = await res.json();
  if (json && json.error) throw new Error((json.error && json.error.message) || "Error de YouTube");
  return (json.items || [])
    .filter((it) => it && it.id && it.id.videoId)
    .map((it) => ({
      v: it.id.videoId,
      t: decodeHtmlEntities(it.snippet.title || ""),
      c: decodeHtmlEntities(it.snippet.channelTitle || "")
    }));
}

function appendYoutubeButton(resultsDiv, q) {
  if (!resultsDiv) return;
  const wrap = document.createElement("div");
  wrap.className = "yt-more";
  wrap.style.cssText = "text-align:center;padding:14px 0 4px;";
  wrap.innerHTML = `<p class="guest-text-large" style="margin:0 0 8px;">¿No está tu canción?</p>
    <button type="button" class="btn-outline btn-lg-guest">${icon("globe")}Buscar en YouTube</button>`;
  wrap.querySelector("button").addEventListener("click", () => searchOnYoutube(q));
  resultsDiv.appendChild(wrap);
}

// Estado de la última búsqueda (para el botón "Buscar en YouTube")
let lastLocalMatches = [];
let lastCatalogMatches = [];

async function searchYouTube() {
  bindBlockedListsSync();

  const inputEl = document.getElementById("search-input");
  const q = (inputEl?.value || "").trim();
  if (!q) return;
  const resultsDiv = document.getElementById("search-results");
  setSearchIdle(false); // el bloque sube con animación para dar espacio a los resultados
  document.getElementById("search-hint")?.classList.add("hidden");
  resultsDiv?.classList.remove("hidden");

  const status = KaraokeSync.getStatus();
  const normFn = window.normalizeMediaText || ((s) => String(s || "").toLowerCase().trim());
  const qNorm = normFn(q);
  const tokens = qNorm.split(" ").filter(Boolean);

  if (resultsDiv) {
    resultsDiv.innerHTML = "<p class='guest-text-large' style='padding:12px 0;'>Buscando...</p>";
  }

  let catalog = localCatalogCache;
  if (!catalog.length) {
    catalog = await refreshLocalCatalogInBackground();
  } else {
    refreshLocalCatalogInBackground();
  }

  const localMatches = filterLocalCatalog(catalog, qNorm, tokens).slice(0, MAX_RESULTS_PER_SOURCE);

  if (status.soloLocalManual || !status.wanOnline) {
    if (localMatches.length > 0) {
      renderSearchResults(resultsDiv, localMatches);
    } else if (resultsDiv) {
      resultsDiv.innerHTML = catalog.length
        ? noResultsHtml(`No hay coincidencias locales para "${escapeHtml(q)}".`)
        : "<p class='guest-text-large'>Sin conexión a internet y sin catálogo local disponible.</p>";
    }
    return;
  }

  await loadYtCatalog();
  const catalogMatches = matchYtLocal(qNorm, tokens, []);
  lastLocalMatches = localMatches;
  lastCatalogMatches = catalogMatches;

  // Hay algo sin gastar cuota: se muestra, con la opción de ir a YouTube
  if (localMatches.length || catalogMatches.length) {
    renderSearchResults(resultsDiv, [...localMatches, ...catalogMatches]);
    appendYoutubeButton(resultsDiv, q);
    return;
  }

  // No hay nada local: se busca en YouTube automáticamente (para quien no ve el botón)
  await searchOnYoutube(q);
}

async function searchOnYoutube(q) {
  const resultsDiv = document.getElementById("search-results");
  const normFn = window.normalizeMediaText || ((s) => String(s || "").toLowerCase().trim());
  const qNorm = normFn(q);
  const localMatches = lastLocalMatches;
  const shownIds = new Set(lastCatalogMatches.map((m) => m.videoId));

  resultsDiv?.querySelector(".yt-more")?.remove();
  if (resultsDiv && !resultsDiv.children.length) {
    resultsDiv.innerHTML = "<p class='guest-text-large' style='padding:12px 0;'>Buscando en YouTube...</p>";
  }

  let items = await getCachedYt(qNorm);
  if (!items) {
    try {
      items = await fetchYtApi(q);
      saveCachedYt(qNorm, items);
    } catch (err) {
      if (localMatches.length || lastCatalogMatches.length) {
        renderSearchResults(resultsDiv, [...localMatches, ...lastCatalogMatches]);
        resultsDiv?.insertAdjacentHTML("beforeend",
          "<p class='guest-text-large' style='color:#6E5648;text-align:center;'>YouTube no respondió (conexión o límite diario). Elige una de estas.</p>");
        return;
      }
      if (resultsDiv) {
        resultsDiv.innerHTML = "<p class='guest-text-large' style='color:#6E5648;'>Error buscando en YouTube (conexión o límite diario de búsquedas). Prueba con otro nombre.</p>";
      }
      return;
    }
  }

  const seenKeys = new Set(localMatches.map((m) => normFn(`${m.artist || ""} ${m.title || ""}`)));
  const ytMatches = items
    .filter((x) => !shownIds.has(x.v) && !isSongBlocked(x.v, x.c) && !seenKeys.has(normFn(x.t)))
    .slice(0, MAX_RESULTS_PER_SOURCE)
    .map(toYtResult);

  const combined = [...localMatches, ...lastCatalogMatches, ...ytMatches];
  if (!combined.length) {
    if (resultsDiv) {
      resultsDiv.innerHTML = noResultsHtml("No se encontraron resultados. Intenta con otro término.");
    }
    return;
  }
  renderSearchResults(resultsDiv, combined);
}

function selectSong(videoId, title, thumb, channelTitle = "", extra = {}) {
  if (extra.source !== "local" && isSongBlocked(videoId, channelTitle)) {
    alert("Este video o canal está bloqueado porque no permite reproducción en pantalla.");
    return;
  }
  tabletPendingSong = {
    videoId,
    title,
    thumb,
    channelTitle,
    source: extra.source || "youtube",
    localUrl: String(extra.localUrl || "").replace(/^http:\/\//i, "https://"),
    file: extra.file || ""
  };
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  const thumbEl = document.getElementById("confirm-thumb");
  if (thumbEl) thumbEl.src = thumb || "icons/icon-192.png";
  const titleEl = document.getElementById("confirm-title");
  if (titleEl) titleEl.innerText = title;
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
  const songToAssign = { ...tabletPendingSong, singer, order: now, createdAt: now };

  const hadCurrent = Boolean(latestCurrentSong);
  if (!hadCurrent && Object.keys(latestQueueData || {}).length === 0) {
    KaraokeSync.setCurrent(songToAssign);
    latestCurrentSong = songToAssign;
  } else {
    KaraokeSync.pushQueueItem(songToAssign);
  }

  const count = Object.keys(latestQueueData || {}).length;
  document.getElementById("guest-search-panel")?.classList.add("hidden");
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-summary").innerHTML = !hadCurrent && count === 0
    ? `<strong>${escapeHtml(songToAssign.title)}</strong> quedó lista en TV para <strong>${escapeHtml(singer)}</strong>.<br>Esperando Play para iniciar.`
    : `<strong>${escapeHtml(songToAssign.title)}</strong> quedó asignada para <strong>${escapeHtml(singer)}</strong>.<br>Hay <strong>${count}</strong> canción(es) en la cola.`;
  document.getElementById("added-card")?.classList.remove("hidden");
  tabletPendingSong = null;
}

function resetGuestSearch() {
  tabletPendingSong = null;
  const si = document.getElementById("search-input");
  const gn = document.getElementById("guest-name");
  if (si) { si.value = ""; si.disabled = false; }
  if (gn) gn.value = "";
  const sr = document.getElementById("search-results");
  if (sr) { sr.innerHTML = ""; sr.classList.remove("hidden"); }
  document.getElementById("search-hint")?.classList.remove("hidden");
  setSearchIdle(true);
  document.getElementById("confirm-card")?.classList.add("hidden");
  document.getElementById("added-card")?.classList.add("hidden");
  document.getElementById("guest-search-panel")?.classList.remove("hidden");
  switchGuestTab("search");
}

function tabletStartCurrentSong() {
  if (latestCurrentSong) {
    KaraokeSync.sendCommand("play", null);
    return;
  }
  const entries = Object.entries(latestQueueData || {}).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  if (!entries.length) return;
  const [firstKey, nextSong] = entries[0];
  KaraokeSync.setCurrent(nextSong);
  KaraokeSync.removeQueueItem(firstKey);
  KaraokeSync.sendCommand("play", null);
}