"""Servidor LAN del karaoke (antes servidor_karaoke.py).

Mismo comportamiento que el original: estado compartido, eventos en vivo (SSE),
catálogo de videos locales, miniaturas y videos con soporte de Range.
Cambios: las carpetas y puertos se pasan al arrancar, corre dentro del lanzador
en un hilo y solo escucha en 127.0.0.1 (Caddy es quien lo publica en la red).
"""

import json
import mimetypes
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote

EXTS = {".mp4", ".webm", ".m4v", ".mov", ".mkv"}
SSE_WRITE_TIMEOUT = 10  # un dispositivo que no responde se descarta en vez de trabar a los demás
VOLATILE_SETTINGS = {"connCmd", "reloadCmd"}

PAGINA_OK = """<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Karaoke conectado</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F7F2;
font-family:Segoe UI,Roboto,sans-serif;color:#383B33;text-align:center;padding:24px">
<div><div style="font-size:52px">&#10003;</div>
<h1 style="color:#6B7456;font-weight:600">Este dispositivo ya puede conectarse</h1>
<p>Vuelve a la app del karaoke.</p></div></body></html>""".encode("utf-8")


class Config:
    port = 8765
    public_port = 8443
    videos_dir = ""
    thumbs_dir = ""
    state_file = ""


CFG = Config()

STATE_LOCK = threading.Lock()
SSE_CLIENTS = []
SSE_LOCK = threading.Lock()

# Dispositivos vistos: IP -> última vez que pidieron algo (cualquier petición cuenta)
VISTOS = {}
VISTOS_LOCK = threading.Lock()
VENTANA_ACTIVO = 60  # segundos


def _estado_inicial():
    return {
        "soloLocal": True,
        "soloLocalUpdatedAt": 0,
        "transportMode": "lan",
        "wanOnline": True,
        "current": None,
        "queue": {},
        "history": {},
        "progress": None,
        "settings": {
            "autoStart": False,
            "waitAudio": True,
            "applauseAudio": True,
            "audioVolume": 60,
            "soloLocal": True,
        },
        "lastCommand": None,
        "updatedAt": int(time.time() * 1000),
    }


LAN_STATE = _estado_inicial()

# ---- Persistencia del estado (cola, historial, canción actual y ajustes) ----
_save_timer = None
_save_lock = threading.Lock()


def _state_to_save():
    with STATE_LOCK:
        settings = {k: v for k, v in LAN_STATE["settings"].items() if k not in VOLATILE_SETTINGS}
        return {
            "current": LAN_STATE.get("current"),
            "queue": LAN_STATE.get("queue") or {},
            "history": LAN_STATE.get("history") or {},
            "settings": settings,
            "savedAt": int(time.time() * 1000),
        }


def _write_state_file():
    if not CFG.state_file:
        return
    try:
        data = _state_to_save()
        tmp = CFG.state_file + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.replace(tmp, CFG.state_file)  # escritura atómica
    except Exception as exc:
        print(f"[Servidor] No se pudo guardar el estado: {exc}")


def schedule_save():
    global _save_timer
    with _save_lock:
        if _save_timer:
            _save_timer.cancel()
        _save_timer = threading.Timer(1.0, _write_state_file)
        _save_timer.daemon = True
        _save_timer.start()


def load_saved_state():
    if not CFG.state_file or not os.path.isfile(CFG.state_file):
        return
    try:
        with open(CFG.state_file, "r", encoding="utf-8") as f:
            data = json.load(f)
        with STATE_LOCK:
            for key in ("current", "queue", "history"):
                if key in data:
                    LAN_STATE[key] = data[key]
            if isinstance(data.get("settings"), dict):
                LAN_STATE["settings"].update(data["settings"])
    except Exception as exc:
        print(f"[Servidor] No se pudo leer el estado guardado: {exc}")


def listar_videos(videos_dir):
    if not videos_dir or not os.path.isdir(videos_dir):
        return []
    try:
        return [f for f in sorted(os.listdir(videos_dir)) if os.path.splitext(f)[1].lower() in EXTS]
    except OSError:
        return []


def build_catalog(host_header=""):
    items = []
    base_host = host_header.strip() or f"127.0.0.1:{CFG.public_port}"
    if ":" not in base_host:
        base_host = f"{base_host}:{CFG.public_port}"
    for fname in listar_videos(CFG.videos_dir):
        base = os.path.splitext(fname)[0].strip()
        if " - " in base:
            title, artist = [p.strip() for p in base.split(" - ", 1)]
        else:
            title, artist = base, "Karaoke Local"

        thumb_name = f"{base}.jpg"
        thumb_path = os.path.join(CFG.thumbs_dir, thumb_name) if CFG.thumbs_dir else ""
        thumb_url = (
            f"https://{base_host}/thumbs/{quote(thumb_name)}"
            if thumb_path and os.path.isfile(thumb_path) and os.path.getsize(thumb_path) > 0
            else ""
        )
        items.append({
            "title": title,
            "artist": artist,
            "file": fname,
            "url": f"https://{base_host}/videos/{quote(fname)}",
            "thumb": thumb_url,
        })
    return items


def broadcast_event(event_name, payload):
    data = f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8")
    with SSE_LOCK:
        alive = []
        for wfile in SSE_CLIENTS:
            try:
                wfile.write(data)
                wfile.flush()
                alive.append(wfile)
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError, OSError):
                pass
        SSE_CLIENTS[:] = alive


def marcar_visto(ip):
    if ip:
        with VISTOS_LOCK:
            VISTOS[ip] = time.time()


def dispositivos_activos():
    limite = time.time() - VENTANA_ACTIVO
    with VISTOS_LOCK:
        for ip in [ip for ip, t in VISTOS.items() if t < limite]:
            del VISTOS[ip]
        return sorted(VISTOS)


def clientes_conectados():
    return len(dispositivos_activos())


class KaraokeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _ip_cliente(self):
        """IP real del dispositivo (Caddy la manda en X-Forwarded-For).
        Las consultas del propio lanzador no cuentan como dispositivo."""
        if (self.headers.get("User-Agent") or "").startswith("KaraokeAJ/"):
            return ""
        reenviada = (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        return reenviada or self.client_address[0]

    def parse_request(self):
        ok = super().parse_request()
        if ok:
            marcar_visto(self._ip_cliente())
        return ok

    def _send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Range, Content-Type")

    def _send_json(self, status, payload):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(raw)

    def _send_empty(self, status):
        self.send_response(status)
        self._send_cors()
        self.send_header("Content-Length", "0")
        self.send_header("Connection", "close")
        self.end_headers()

    def _read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_OPTIONS(self):
        self._send_empty(204)

    def do_POST(self):
        path = unquote(self.path.split("?", 1)[0])
        try:
            body = self._read_json_body()
        except Exception:
            self._send_json(400, {"ok": False, "error": "JSON inválido"})
            return

        if path == "/api/state":
            with STATE_LOCK:
                for key in ("transportMode", "wanOnline", "current", "queue", "history", "progress"):
                    if key in body:
                        LAN_STATE[key] = body[key]
                if isinstance(body.get("settings"), dict):
                    LAN_STATE["settings"].update(body["settings"])
                LAN_STATE["updatedAt"] = int(time.time() * 1000)
                snapshot = dict(LAN_STATE)
            broadcast_event("state", snapshot)
            schedule_save()
            self._send_json(200, {"ok": True})
            return

        if path == "/api/command":
            with STATE_LOCK:
                LAN_STATE["lastCommand"] = body
                LAN_STATE["updatedAt"] = int(time.time() * 1000)
                cmd = dict(body)
            broadcast_event("command", cmd)
            self._send_json(200, {"ok": True})
            return

        self._send_json(404, {"ok": False, "error": "Ruta no encontrada"})

    def _send_file(self, full_path, mime, extra_headers=None):
        file_size = os.path.getsize(full_path)
        range_header = self.headers.get("Range")
        try:
            if range_header and range_header.startswith("bytes="):
                rng = range_header.replace("bytes=", "").split("-", 1)
                start = int(rng[0]) if rng[0] else 0
                end = int(rng[1]) if len(rng) > 1 and rng[1] else file_size - 1
                end = min(end, file_size - 1)
                if start > end:
                    self.send_response(416)
                    self._send_cors()
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    return
                length = end - start + 1
                self.send_response(206)
                self._send_cors()
                self.send_header("Content-Type", mime)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                self.send_header("Content-Length", str(length))
            else:
                start, length = 0, file_size
                self.send_response(200)
                self._send_cors()
                self.send_header("Content-Type", mime)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(file_size))
            for k, v in (extra_headers or {}).items():
                self.send_header(k, v)
            self.send_header("Connection", "close")
            self.end_headers()
            with open(full_path, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError, OSError):
            pass

    @staticmethod
    def _dentro_de(carpeta, rel):
        if not carpeta:
            return None
        base = os.path.abspath(carpeta)
        full = os.path.abspath(os.path.join(base, rel))
        if os.path.commonpath([base, full]) != base or not os.path.isfile(full):
            return None
        return full

    def do_GET(self):
        path = unquote(self.path.split("?", 1)[0])

        if path in ("/", "/index.html"):
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(PAGINA_OK)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(PAGINA_OK)
            return

        if path == "/health":
            activos = dispositivos_activos()
            self._send_json(200, {"ok": True, "service": "karaoke-lan", "clients": len(activos), "devices": activos})
            return

        if path == "/api/state":
            with STATE_LOCK:
                snapshot = dict(LAN_STATE)
            self._send_json(200, snapshot)
            return

        if path == "/api/events":
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()
            try:
                self.connection.settimeout(SSE_WRITE_TIMEOUT)
            except Exception:
                pass
            ip = self._ip_cliente()
            with SSE_LOCK:
                SSE_CLIENTS.append(self.wfile)
            with STATE_LOCK:
                initial = dict(LAN_STATE)
            try:
                msg = f"event: state\ndata: {json.dumps(initial, ensure_ascii=False)}\n\n".encode("utf-8")
                self.wfile.write(msg)
                self.wfile.flush()
                while not _detener.is_set():
                    _detener.wait(15)
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
                    marcar_visto(ip)  # sigue conectado aunque no pida nada más
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError, OSError):
                pass
            finally:
                with SSE_LOCK:
                    if self.wfile in SSE_CLIENTS:
                        SSE_CLIENTS.remove(self.wfile)
            return

        if path == "/catalog.json":
            payload = json.dumps(build_catalog(self.headers.get("Host", "")), ensure_ascii=False, indent=2).encode("utf-8")
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(payload)
            return

        if path.startswith("/thumbs/"):
            full = self._dentro_de(CFG.thumbs_dir, path[len("/thumbs/"):])
            if not full:
                self._send_empty(404)
                return
            self._send_file(full, mimetypes.guess_type(full)[0] or "image/jpeg",
                            {"Cache-Control": "public, max-age=86400"})
            return

        if path.startswith("/videos/"):
            full = self._dentro_de(CFG.videos_dir, path[len("/videos/"):])
            if not full:
                self._send_empty(404)
                return
            self._send_file(full, mimetypes.guess_type(full)[0] or "video/mp4")
            return

        self._send_empty(404)

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError, OSError):
            pass

    def log_message(self, fmt, *args):
        pass


_server = None
_hilo = None
_detener = threading.Event()


def iniciar(port, public_port, videos_dir, thumbs_dir, state_file):
    """Arranca el servidor en un hilo. Lanza OSError si el puerto está ocupado."""
    global _server, _hilo
    if _server:
        return
    CFG.port = int(port)
    CFG.public_port = int(public_port)
    CFG.videos_dir = videos_dir or ""
    CFG.thumbs_dir = thumbs_dir or ""
    CFG.state_file = state_file or ""
    _detener.clear()
    load_saved_state()
    srv = ThreadingHTTPServer(("127.0.0.1", CFG.port), KaraokeHandler)
    srv.daemon_threads = True
    _server = srv
    _hilo = threading.Thread(target=srv.serve_forever, name="servidor-karaoke", daemon=True)
    _hilo.start()


def actualizar_carpetas(videos_dir, thumbs_dir):
    CFG.videos_dir = videos_dir or ""
    CFG.thumbs_dir = thumbs_dir or ""


def detener():
    global _server, _hilo
    srv = _server
    _server = None
    if not srv:
        return
    _detener.set()
    _write_state_file()
    try:
        srv.shutdown()
        srv.server_close()
    except Exception:
        pass
    _hilo = None


def activo():
    return _server is not None


if __name__ == "__main__":
    import sys

    base = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
    iniciar(8765, 8443, os.path.join(base, "Videos"), os.path.join(base, "Thumbs"),
            os.path.join(base, "estado_karaoke.json"))
    print("Servidor en http://127.0.0.1:8765  (Ctrl+C para salir)")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        detener()
