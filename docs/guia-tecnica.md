# Guía técnica

Cómo está hecha la app por dentro. Describe `main` al 21 de diciembre de 2026 y el lanzador 0.1.0 de la rama `lanzador-windows`.

## Resumen

Es una página estática en HTML, CSS y JavaScript, sin framework ni compilación. GitHub Pages la publica.

```mermaid
flowchart LR
  T[Tablet] --- S
  A[Admin] --- S
  V[TV] --- S
  P[Teleprompter] --- S
  S[KaraokeSync<br>js/config.js] -->|modo Nube| F[(Firebase)]
  S -->|modo LAN| C[Caddy :8443 HTTPS]
  C --> L[Servidor Python :8765]
  L --> D[(Videos y miniaturas)]
```

Las vistas nunca se hablan entre sí: leen y escriben por `KaraokeSync`, que envía los datos por Firebase o por la LAN. **La TV manda:** es la única que reproduce con sonido, publica el avance y decide cuándo termina una canción.

## Archivos

Los scripts se cargan en este orden y comparten variables globales: `config.js`, `tv.js`, `teleprompter.js`, `tablet.js`, `admin.js`.

| Archivo | Responsabilidad |
|---|---|
| `js/config.js` | Firebase, dirección LAN, `KaraokeSync`, cambio de vista (`setAppModeView`), íconos |
| `js/tv.js` | Reproductores de YouTube y local, pantallas, audios, fin de canción |
| `js/tablet.js` | Búsqueda, catálogo, caché de YouTube, canales bloqueados |
| `js/admin.js` | Comandos, fila, historial, estado del sistema |
| `js/teleprompter.js` | Segundo reproductor, silenciado y sincronizado con la TV |
| `index.html` | Marcado, íconos, pantalla completa, contraseña de Admin |

Servicios externos: Firebase 10.12.2, YouTube IFrame API, YouTube Data API v3, NoSleep.js 0.12.0 y Google Fonts.

## KaraokeSync

Se escucha con `KaraokeSync.on(ruta, callback)`. El callback recibe un objeto con `.val()`, igual que en Firebase.

| Función | Uso |
|---|---|
| `setMode("cloud" \| "lan")` | Cambiar de modo |
| `setCurrent`, `setQueue`, `setProgress`, `setSetting` | Guardar estado |
| `pushQueueItem`, `removeQueueItem` | Fila |
| `pushHistoryItem`, `removeHistoryItem`, `clearHistory` | Historial |
| `sendCommand(accion, valor)`, `sendAudioCommand(accion)` | Órdenes para la TV |
| `reloadAll()` | Actualizar todos los dispositivos |
| `getStatus()`, `checkLanHealth()` | Estado de la conexión |

### Datos en Firebase

| Ruta | Contenido |
|---|---|
| `karaoke/current` | Canción actual |
| `karaoke/queue`, `karaoke/history` | Canciones, por clave |
| `karaoke/progress` | Avance de la TV, cada segundo |
| `karaoke/command`, `karaoke/audioCommand` | Última orden, con marca de tiempo `ts` |
| `karaoke/settings/*` | `autoStart`, `waitAudio`, `applauseAudio`, `audioVolume`, `manualMode`, `soloLocal`, `reloadCmd` |
| `karaoke/blockedVideos`, `karaoke/blockedChannels` | Lo que no se puede reproducir |
| `karaoke/ytCache` | Búsquedas de YouTube guardadas 30 días |

Las reglas de seguridad de Firebase no están en el repositorio. Se ven en la consola de Firebase.

Una canción tiene esta forma:

```json
{
  "videoId": "OO0z29bxsI0",
  "title": "Juan Gabriel - Noa Noa",
  "singer": "Los primos",
  "source": "youtube",
  "channelTitle": "KaraokeMedia",
  "thumb": "https://i.ytimg.com/vi/OO0z29bxsI0/mqdefault.jpg",
  "localUrl": "",
  "file": "",
  "order": 1798000000000,
  "createdAt": 1798000000000
}
```

La fila se ordena por `order`. En los videos del PC, `source` es `local` y se usan `localUrl` y `file`.

Órdenes que entiende la TV: `play`, `pause`, `seek`, `rewind`, `forward`, `volume`, `mute`, `stopNext`, `idle`, `applause`. Las ignora hasta que alguien toca *Activar Pantalla y Audio*, porque el navegador exige un toque para reproducir sonido.

### Reglas que conviene no romper

- **La primera orden recibida al conectarse no se ejecuta.** Es la última que quedó guardada, no una nueva.
- **Cada orden se ejecuta una sola vez**, según su `ts`.
- **Nube y LAN tienen estados separados.** Al cambiar de modo se carga el del destino, sin mezclarlos.
- **Al volver de LAN a Nube**, el aviso viaja primero por la LAN (`connCmd`), para los dispositivos que no tienen internet.
- **Los listeners se registran una sola vez**, aunque se cambie de vista varias veces.

## Recorrido de una canción

1. La tablet la agrega a la fila. Si no hay nada sonando ni en espera, pasa directo a ser la actual.
2. La TV muestra "¡Prepárate!", o la reproduce si `autoStart` está activo.
3. La TV publica `progress` y el teleprompter lo sigue. Corrige diferencias de más de 0,8 s.
4. Al terminar, `handleSongEnded` la guarda en el historial y muestra los aplausos 4,5 s.
5. La TV toma la siguiente de la fila.

Errores de YouTube: con 101 y 150 se bloquean el video y el canal; con 100, solo el video. En todos los casos la TV pasa al siguiente turno, salvo si no hay internet: ahí la canción espera.

## Servidor LAN

La página está en HTTPS, así que el navegador solo le permite hablar con servidores HTTPS. Caddy pone el certificado y pasa las peticiones al servidor de Python, que escucha únicamente dentro del PC.

| Petición | Respuesta |
|---|---|
| `GET /health` | Estado y número de dispositivos conectados |
| `GET /api/state` | Estado completo |
| `POST /api/state` | Mezcla cambios parciales y avisa a todos |
| `GET /api/events` | Eventos en vivo (SSE): `state` y `command` |
| `POST /api/command` | Envía una orden |
| `GET /catalog.json` | Videos del PC |
| `GET /videos/…`, `GET /thumbs/…` | Archivos. Admite saltar a cualquier punto del video. |

La fila, el historial, la canción actual y los ajustes se guardan en `estado_karaoke.json`. Sobreviven a un reinicio.

La dirección LAN se busca en este orden: `?lan=` en la URL (y queda guardada), la guardada en el dispositivo, y la que viene por defecto en `config.js`.

## Lanzador para Windows

Python con pywebview, empaquetado con PyInstaller e Inno Setup.

| Archivo | Responsabilidad |
|---|---|
| `nucleo.py` | Configuración, red, Caddy, códigos QR, abrir Chrome, buscar actualizaciones |
| `servidor.py` | Servidor LAN |
| `app.py` | Ventana y funciones que usa la interfaz |
| `ui/` | Interfaz |

Más detalle en su [LEEME](https://github.com/juanse0329/Karaoke-Boda-Aleja-y-Juanse/blob/lanzador-windows/lanzador/LEEME.md).

## Caché

`sw.js` trata los archivos de dos maneras:

- **HTML, JS, CSS y JSON:** primero la red. Sin internet usa la última copia guardada.
- **Imágenes, íconos y fuente local:** primero la copia guardada. Por eso hay que cambiar `CACHE_NAME` al reemplazarlos.

Audios, videos y todo lo de otros dominios quedan por fuera.

## Datos guardados en cada dispositivo

| Clave de `localStorage` | Contenido |
|---|---|
| `karaoke_manual_mode_v1` | Nube o LAN |
| `karaoke_lan_server_url_v1` | Dirección del servidor |
| `karaoke_solo_local_search_v1` | Modo Solo local |
| `karaoke_default_view` | Vista al abrir la app instalada: `admin`, `guest`, `tv` o `teleprompter`. No la escribe la app; se define a mano. |
| `karaoke_tp_mirror_v1` | Espejo del teleprompter |
| `karaoke_local_catalog_cache_v1`, `karaoke_yt_search_cache_v1` | Copias para buscar más rápido |
| `karaoke_blocked_videos_v1`, `karaoke_blocked_channels_v1` | Bloqueados |

La contraseña correcta de Admin se recuerda en `sessionStorage`, hasta cerrar la pestaña.

## Restos de versiones anteriores

El espejo en vivo por WebRTC se descartó, pero quedan `sendRtc`, `karaoke/rtc` y estilos `.tp-source` y `#btn-tv-share` sin uso. Se pueden quitar cuando haya tiempo para probar.
