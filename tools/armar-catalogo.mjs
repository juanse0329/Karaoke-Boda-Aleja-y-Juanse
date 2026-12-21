// Arma catalogo-youtube.json con los videos de canales y listas de karaoke.
// No usa search.list: solo playlistItems.list y videos.list (1 unidad por cada 50 videos),
// así que 5.000 canciones cuestan unas 200 de las 10.000 unidades diarias.
//
// Uso (Node 18 o más nuevo):
//   YT_API_KEY=tu_clave node tools/armar-catalogo.mjs
//   (en Windows PowerShell:  $env:YT_API_KEY="tu_clave"; node tools/armar-catalogo.mjs)
//
// Los canales y listas se configuran en tools/canales-karaoke.json.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(here, "canales-karaoke.json");
const OUT_PATH = path.join(here, "..", "catalogo-youtube.json");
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

async function videosDeLista(playlistId, max, canal = "") {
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
const fuentes = Array.isArray(config.fuentes) ? config.fuentes : [];
const todos = new Map();

for (const f of fuentes) {
  const max = Number(f.max) || 1000;
  try {
    let listaId = f.playlistId;
    let nombre = f.playlistId;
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
    const lista = await videosDeLista(listaId, max, f.handle ? nombre : "");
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
