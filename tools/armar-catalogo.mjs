// Arma catalogo-youtube.json con los videos de canales y listas de karaoke.
// No usa search.list: solo playlistItems.list y videos.list (1 unidad por cada 50 videos),
// así que 5.000 canciones cuestan unas 200 de las 10.000 unidades diarias.
//
// Uso (Node 18 o más nuevo):
//   YT_API_KEY=tu_clave node tools/armar-catalogo.mjs
//   (en Windows PowerShell:  $env:YT_API_KEY="tu_clave"; node tools/armar-catalogo.mjs)
//
// Los canales y listas se configuran en tools/canales-karaoke.json.
// Con "descubrir.activo": true, el script además busca solo canales de karaoke en español
// (gasta 1 de las 100 búsquedas diarias por cada frase de "descubrir.busquedas", solo al correrlo)
// y guarda lo que encuentra en tools/canales-descubiertos.json para revisarlo.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(here, "canales-karaoke.json");
const OUT_PATH = path.join(here, "..", "catalogo-youtube.json");
const FOUND_PATH = path.join(here, "canales-descubiertos.json");
const API = "https://www.googleapis.com/youtube/v3";

const KEY = process.env.YT_API_KEY;
if (!KEY) {
  console.error("Falta la clave: define la variable YT_API_KEY antes de correr el script.");
  process.exit(1);
}

let unidades = 0;

async function api(endpoint, params) {
  const qs = new URLSearchParams({ ...params, key: KEY });
  const res = await fetch(`${API}/${endpoint}?${qs}`);
  unidades += 1;
  const json = await res.json();
  if (json.error) throw new Error(`${endpoint}: ${json.error.message}`);
  return json;
}

async function uploadsPlaylist(handle) {
  const h = handle.startsWith("@") ? handle : "@" + handle;
  const json = await api("channels", { part: "contentDetails,snippet", forHandle: h });
  const ch = json.items && json.items[0];
  if (!ch) return null;
  return { id: ch.contentDetails.relatedPlaylists.uploads, nombre: ch.snippet.title };
}

// Busca canales de karaoke en español y se queda con los más grandes
async function descubrirCanales(cfg) {
  const busquedas = Array.isArray(cfg.busquedas) ? cfg.busquedas : [];
  const minSubs = Number(cfg.minSuscriptores) || 20000;
  const minVideos = Number(cfg.minVideos) || 80;
  const maxCanales = Number(cfg.maxCanales) || 12;
  const ids = new Set();
  for (const q of busquedas) {
    try {
      const json = await api("search", {
        part: "snippet", type: "channel", q, maxResults: "15",
        relevanceLanguage: "es", regionCode: cfg.region || "CO"
      });
      (json.items || []).forEach((it) => it.snippet && it.snippet.channelId && ids.add(it.snippet.channelId));
    } catch (e) {
      console.warn(`Búsqueda de canales "${q}" falló: ${e.message}`);
    }
  }
  const lista = [...ids];
  const canales = [];
  for (let i = 0; i < lista.length; i += 50) {
    const json = await api("channels", { part: "snippet,statistics,contentDetails", id: lista.slice(i, i + 50).join(","), maxResults: "50" });
    for (const ch of json.items || []) {
      const texto = `${ch.snippet.title} ${ch.snippet.description || ""}`.toLowerCase();
      const subs = Number(ch.statistics.subscriberCount) || 0;
      const vids = Number(ch.statistics.videoCount) || 0;
      if (!/karaoke|pista|instrumental/.test(texto) || subs < minSubs || vids < minVideos) continue;
      canales.push({
        channelId: ch.id,
        nombre: ch.snippet.title,
        handle: ch.snippet.customUrl || "",
        suscriptores: subs,
        videos: vids,
        uploads: ch.contentDetails.relatedPlaylists.uploads
      });
    }
  }
  canales.sort((a, b) => b.suscriptores - a.suscriptores);
  return canales.slice(0, maxCanales);
}

async function videosDeLista(playlistId, max, canal = "", soloKaraoke = false) {
  const out = [];
  let pageToken = "";
  do {
    const json = await api("playlistItems", {
      part: "snippet",
      playlistId,
      maxResults: "50",
      ...(pageToken ? { pageToken } : {})
    });
    for (const it of json.items || []) {
      const v = it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId;
      const t = it.snippet && it.snippet.title;
      if (!v || !t || t === "Private video" || t === "Deleted video") continue;
      if (soloKaraoke && !/karaoke|instrumental|pista|letra/i.test(t)) continue;
      out.push({ v, t, c: it.snippet.videoOwnerChannelTitle || canal || it.snippet.channelTitle || "" });
      if (out.length >= max) return out;
    }
    pageToken = json.nextPageToken || "";
  } while (pageToken);
  return out;
}

// Deja solo los videos públicos que se pueden reproducir dentro de la app
async function filtrarReproducibles(videos) {
  const ok = new Set();
  for (let i = 0; i < videos.length; i += 50) {
    const ids = videos.slice(i, i + 50).map((x) => x.v).join(",");
    const json = await api("videos", { part: "status", id: ids, maxResults: "50" });
    for (const it of json.items || []) {
      if (it.status && it.status.embeddable && it.status.privacyStatus === "public") ok.add(it.id);
    }
  }
  return videos.filter((x) => ok.has(x.v));
}

const config = JSON.parse(await readFile(CONFIG_PATH, "utf8"));
const fuentes = Array.isArray(config.fuentes) ? [...config.fuentes] : [];
const todos = new Map();

if (config.descubrir && config.descubrir.activo) {
  const encontrados = await descubrirCanales(config.descubrir);
  await writeFile(FOUND_PATH, JSON.stringify({ generado: new Date().toISOString(), canales: encontrados }, null, 2));
  console.log(`Descubrí ${encontrados.length} canales de karaoke (lista en tools/canales-descubiertos.json):`);
  const ya = new Set(fuentes.map((f) => f.channelId).filter(Boolean));
  for (const c of encontrados) {
    console.log(`  - ${c.nombre} ${c.handle} (${c.suscriptores.toLocaleString("es-CO")} suscriptores)`);
    if (!ya.has(c.channelId)) {
      fuentes.push({ playlistId: c.uploads, nombre: c.nombre, max: Number(config.descubrir.maxPorCanal) || 600, soloKaraoke: true });
    }
  }
  console.log("");
}

for (const f of fuentes) {
  const max = Number(f.max) || 1000;
  try {
    let listaId = f.playlistId;
    let nombre = f.nombre || f.playlistId;
    if (!listaId && f.channelId) {
      listaId = "UU" + String(f.channelId).slice(2); // lista de subidas del canal
      nombre = f.nombre || f.channelId;
    }
    if (!listaId && f.handle) {
      const up = await uploadsPlaylist(f.handle);
      if (!up) {
        console.warn(`No encontré el canal ${f.handle}: revisa el @ en la URL del canal.`);
        continue;
      }
      listaId = up.id;
      nombre = up.nombre;
    }
    if (!listaId) continue;
    const lista = await videosDeLista(listaId, max, nombre && nombre !== listaId ? nombre : "", Boolean(f.soloKaraoke));
    lista.forEach((x) => { if (!todos.has(x.v)) todos.set(x.v, x); });
    console.log(`${nombre}: ${lista.length} videos`);
  } catch (e) {
    console.warn(`Falló ${f.handle || f.playlistId}: ${e.message}`);
  }
}

const videos = await filtrarReproducibles([...todos.values()]);
await writeFile(
  OUT_PATH,
  JSON.stringify({ generado: new Date().toISOString(), total: videos.length, videos })
);
console.log(`\nListo: ${videos.length} canciones en catalogo-youtube.json (gastó ~${unidades} unidades de cuota).`);
