"""Lógica del lanzador: configuración, red, Caddy, chequeos, Chrome y actualizaciones.

No depende de la ventana, así que se puede probar sin interfaz.
"""

import ipaddress
import json
import os
import re
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from urllib.parse import quote

from . import VERSION, servidor

REPO = "juanse0329/Karaoke-Boda-Aleja-y-Juanse"
WEB_POR_DEFECTO = "https://juanse0329.github.io/Karaoke-Boda-Aleja-y-Juanse/"
ES_WINDOWS = sys.platform == "win32"
SIN_VENTANA = getattr(subprocess, "CREATE_NO_WINDOW", 0)


# ---------------------------------------------------------------- rutas

def carpeta_recursos():
    """Donde quedan ui/ y bin/ (dentro del .exe o junto al código)."""
    if getattr(sys, "frozen", False):
        return getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


def carpeta_datos():
    """Configuración y estado del cliente: %LOCALAPPDATA%\\KaraokeAJ (se conserva al actualizar)."""
    base = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), ".local", "share")
    ruta = os.path.join(base, "KaraokeAJ")
    os.makedirs(ruta, exist_ok=True)
    return ruta


def ruta_caddy():
    nombre = "caddy.exe" if ES_WINDOWS else "caddy"
    for cand in (os.path.join(carpeta_recursos(), "bin", nombre),
                 os.path.join(os.path.dirname(carpeta_recursos()), "bin", nombre)):
        if os.path.isfile(cand):
            return cand
    return ""


# ---------------------------------------------------------------- configuración

CONFIG_POR_DEFECTO = {
    "configurado": False,
    "evento": "Karaoke",
    "carpeta_videos": "",
    "carpeta_miniaturas": "",
    "puerto_https": 8443,
    "puerto_local": 8765,
    "ip_manual": "",
    "web_url": WEB_POR_DEFECTO,
    "arrancar_servidores_al_abrir": True,
    "tv_modo_kiosco": True,
}


def _ruta_config():
    return os.path.join(carpeta_datos(), "config.json")


def leer_config():
    cfg = dict(CONFIG_POR_DEFECTO)
    try:
        with open(_ruta_config(), "r", encoding="utf-8") as f:
            guardada = json.load(f)
        if isinstance(guardada, dict):
            cfg.update({k: v for k, v in guardada.items() if k in CONFIG_POR_DEFECTO})
    except (OSError, ValueError):
        pass
    return cfg


def guardar_config(cfg):
    limpia = dict(CONFIG_POR_DEFECTO)
    limpia.update({k: v for k, v in cfg.items() if k in CONFIG_POR_DEFECTO})
    tmp = _ruta_config() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(limpia, f, ensure_ascii=False, indent=2)
    os.replace(tmp, _ruta_config())
    return limpia


def sugerir_carpetas():
    """Si el PC ya tiene la carpeta del karaoke de la boda, la propone."""
    for base in (r"D:\KaraokeBoda", r"C:\KaraokeBoda", os.path.join(os.path.expanduser("~"), "KaraokeBoda")):
        videos = os.path.join(base, "Videos")
        if os.path.isdir(videos):
            thumbs = os.path.join(base, "Thumbs")
            return {"carpeta_videos": videos, "carpeta_miniaturas": thumbs if os.path.isdir(thumbs) else ""}
    return {"carpeta_videos": "", "carpeta_miniaturas": ""}


def miniaturas_para(carpeta_videos):
    """Busca una carpeta Thumbs (o Miniaturas) junto a la de videos."""
    if not carpeta_videos:
        return ""
    padre = os.path.dirname(os.path.abspath(carpeta_videos))
    for nombre in ("Thumbs", "Miniaturas", "thumbs"):
        for base in (carpeta_videos, padre):
            cand = os.path.join(base, nombre)
            if os.path.isdir(cand):
                return cand
    return ""


def contar_canciones(carpeta):
    return len(servidor.listar_videos(carpeta))


def num(valor, defecto, minimo=1, maximo=65535):
    try:
        n = int(valor)
        return n if minimo <= n <= maximo else defecto
    except (TypeError, ValueError):
        return defecto


# ---------------------------------------------------------------- red

def es_ipv4(ip):
    try:
        return isinstance(ipaddress.ip_address(str(ip).strip()), ipaddress.IPv4Address)
    except ValueError:
        return False


def ips_locales():
    """Todas las IPv4 privadas del PC, la de la ruta principal primero."""
    vistas = []

    def agregar(ip):
        if es_ipv4(ip) and not ip.startswith(("127.", "169.254.")) and ip not in vistas:
            vistas.append(ip)

    try:  # la IP con la que el PC sale a la red (no envía nada)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.connect(("10.255.255.255", 1))
        agregar(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            agregar(info[4][0])
    except OSError:
        pass
    privadas = [ip for ip in vistas if ipaddress.ip_address(ip).is_private]
    return privadas or vistas


def ip_actual(cfg):
    manual = str(cfg.get("ip_manual") or "").strip()
    if es_ipv4(manual):
        return manual
    ips = ips_locales()
    return ips[0] if ips else ""


def _get(url, timeout=2.0, verificar=True, cabeza=False, local=False):
    ctx = ssl.create_default_context() if verificar else ssl._create_unverified_context()
    manejadores = [urllib.request.HTTPSHandler(context=ctx)]
    if local:  # las pruebas a este mismo PC nunca pasan por un proxy del sistema
        manejadores.append(urllib.request.ProxyHandler({}))
    abridor = urllib.request.build_opener(*manejadores)
    req = urllib.request.Request(url, method="HEAD" if cabeza else "GET",
                                 headers={"Cache-Control": "no-cache", "User-Agent": f"KaraokeAJ/{VERSION}"})
    with abridor.open(req, timeout=timeout) as resp:
        return resp.status, (b"" if cabeza else resp.read())


def salud_local(puerto):
    try:
        estado, cuerpo = _get(f"http://127.0.0.1:{puerto}/health", timeout=1.2, local=True)
        return estado == 200, json.loads(cuerpo or b"{}")
    except (urllib.error.URLError, OSError, ValueError):
        return False, {}


def salud_https(ip, puerto):
    if not ip:
        return False
    try:
        estado, _ = _get(f"https://{ip}:{puerto}/health", timeout=1.5, verificar=False, local=True)
        return estado == 200
    except (urllib.error.URLError, OSError):
        return False


def hay_internet(web_url):
    try:
        estado, _ = _get(web_url, timeout=3.0, cabeza=True)
        return 200 <= estado < 400
    except (urllib.error.URLError, OSError):
        return False


def puerto_libre(puerto, host="0.0.0.0"):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if not ES_WINDOWS:  # en Linux/Mac las conexiones recién cerradas no deben contar como "ocupado"
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind((host, puerto))
        return True
    except OSError:
        return False
    finally:
        s.close()


# ---------------------------------------------------------------- Caddy

def texto_caddyfile(ip, puerto_https, puerto_local):
    return (
        "{\n"
        "    local_certs\n"
        "    admin off\n"
        "}\n\n"
        f"{ip}:{puerto_https} {{\n"
        "    tls internal\n"
        f"    reverse_proxy 127.0.0.1:{puerto_local}\n"
        "}\n"
    )


class Caddy:
    def __init__(self):
        self.proc = None
        self.ip = ""
        self.error = ""
        self.log = os.path.join(carpeta_datos(), "caddy.log")
        self._pid = os.path.join(carpeta_datos(), "caddy.pid")

    def _cerrar_huerfano(self):
        """Si el lanzador se cerró mal, cierra el Caddy que dejó abierto."""
        try:
            with open(self._pid, "r", encoding="utf-8") as f:
                pid = int(f.read().strip())
        except (OSError, ValueError):
            return
        if ES_WINDOWS:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True, creationflags=SIN_VENTANA)
        else:
            try:
                os.kill(pid, 15)
            except OSError:
                pass
        try:
            os.remove(self._pid)
        except OSError:
            pass
        time.sleep(0.4)

    def iniciar(self, ip, puerto_https, puerto_local):
        self.detener()
        self._cerrar_huerfano()
        self.error = ""
        exe = ruta_caddy()
        if not exe:
            self.error = "No se encontró caddy.exe dentro del programa."
            return False
        if not es_ipv4(ip):
            self.error = "No hay una IP de red. Conecta el PC al wifi o al cable."
            return False
        if not puerto_libre(puerto_https):
            self.error = (f"El puerto {puerto_https} está ocupado. Cierra el karaoke anterior "
                          "(o el Caddy de D:\\KaraokeBoda) y vuelve a intentar.")
            return False
        archivo = os.path.join(carpeta_datos(), "Caddyfile")
        with open(archivo, "w", encoding="utf-8") as f:
            f.write(texto_caddyfile(ip, puerto_https, puerto_local))
        log = open(self.log, "ab")
        try:
            self.proc = subprocess.Popen(
                [exe, "run", "--config", archivo, "--adapter", "caddyfile"],
                cwd=carpeta_datos(), stdout=log, stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL, creationflags=SIN_VENTANA,
            )
        except OSError as exc:
            self.error = f"No se pudo abrir Caddy: {exc}"
            return False
        finally:
            log.close()
        with open(self._pid, "w", encoding="utf-8") as f:
            f.write(str(self.proc.pid))
        self.ip = ip
        return True

    def vivo(self):
        return self.proc is not None and self.proc.poll() is None

    def ultimas_lineas(self, n=6):
        try:
            with open(self.log, "rb") as f:
                f.seek(0, 2)
                f.seek(max(0, f.tell() - 4000))
                lineas = f.read().decode("utf-8", "replace").strip().splitlines()
            return "\n".join(lineas[-n:])
        except OSError:
            return ""

    def detener(self):
        proc, self.proc = self.proc, None
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                proc.kill()
        try:
            os.remove(self._pid)
        except OSError:
            pass


# ---------------------------------------------------------------- direcciones y QR

def url_vista(cfg, ip, vista):
    base = (cfg.get("web_url") or WEB_POR_DEFECTO).strip()
    if not base.endswith("/") and "?" not in base:
        base += "/"
    lan = f"https://{ip}:{num(cfg.get('puerto_https'), 8443)}"
    return f"{base}?modo={vista}&lan={quote(lan, safe=':/')}"


def qr_svg(texto):
    import segno

    # omitsize deja el viewBox: así el código se ajusta al recuadro y no se corta en modo ventana
    return segno.make(texto, error="m").svg_inline(omitsize=True, border=2, dark="#383B33", light="#FFFFFF")


# ---------------------------------------------------------------- Chrome / Edge

def _navegadores():
    rutas = []
    for var, sub in (("PROGRAMFILES", r"Google\Chrome\Application\chrome.exe"),
                     ("PROGRAMFILES(X86)", r"Google\Chrome\Application\chrome.exe"),
                     ("LOCALAPPDATA", r"Google\Chrome\Application\chrome.exe"),
                     ("PROGRAMFILES(X86)", r"Microsoft\Edge\Application\msedge.exe"),
                     ("PROGRAMFILES", r"Microsoft\Edge\Application\msedge.exe")):
        base = os.environ.get(var)
        if base:
            rutas.append(os.path.join(base, sub))
    return [r for r in rutas if os.path.isfile(r)]


def abrir_pantalla(url, perfil, kiosco=True):
    """Abre la vista en una ventana propia de Chrome (o Edge).

    Usa un perfil aparte para que el modo kiosco funcione aunque Chrome ya esté abierto.
    """
    nav = _navegadores()
    if not nav:
        webbrowser.open(url)
        return "navegador predeterminado"
    datos = os.path.join(carpeta_datos(), f"perfil-{perfil}")
    args = [nav[0], f"--user-data-dir={datos}", "--no-first-run", "--no-default-browser-check",
            "--autoplay-policy=no-user-gesture-required", "--disable-features=Translate",
            "--kiosk" if kiosco else "--start-fullscreen", url]
    subprocess.Popen(args, creationflags=SIN_VENTANA)
    return os.path.basename(nav[0])


# ---------------------------------------------------------------- actualizaciones

def _version_tupla(texto):
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", texto or "")
    return tuple(int(x) for x in m.groups()) if m else (0, 0, 0)


def buscar_actualizacion():
    try:
        _, cuerpo = _get(f"https://api.github.com/repos/{REPO}/releases?per_page=15", timeout=5)
        versiones = json.loads(cuerpo)
    except (urllib.error.URLError, OSError, ValueError):
        return {"ok": False, "actual": VERSION}
    mejor = None
    for rel in versiones:
        tag = rel.get("tag_name", "")
        if not tag.startswith("lanzador-v") or rel.get("draft") or rel.get("prerelease"):
            continue
        if mejor is None or _version_tupla(tag) > _version_tupla(mejor["tag_name"]):
            mejor = rel
    if not mejor:
        return {"ok": True, "actual": VERSION, "nueva": False}
    nueva = _version_tupla(mejor["tag_name"]) > _version_tupla(VERSION)
    return {"ok": True, "actual": VERSION, "nueva": nueva,
            "version": mejor["tag_name"].replace("lanzador-v", ""), "url": mejor.get("html_url", "")}


# ---------------------------------------------------------------- el karaoke completo

class Karaoke:
    """Enciende, vigila y apaga el servidor y Caddy."""

    def __init__(self):
        self.cfg = leer_config()
        self.caddy = Caddy()
        self.lock = threading.RLock()
        self.encendido = False
        self.error = ""
        self.aviso = ""
        self._internet = (0.0, False)

    def recargar(self):
        self.cfg = leer_config()
        servidor.actualizar_carpetas(self.cfg["carpeta_videos"], self.cfg["carpeta_miniaturas"])

    def encender(self):
        with self.lock:
            self.error = ""
            self.aviso = ""
            cfg = self.cfg
            p_local = num(cfg["puerto_local"], 8765)
            p_https = num(cfg["puerto_https"], 8443)
            if not servidor.activo():
                try:
                    servidor.iniciar(p_local, p_https, cfg["carpeta_videos"], cfg["carpeta_miniaturas"],
                                     os.path.join(carpeta_datos(), "estado_karaoke.json"))
                except OSError:
                    self.error = (f"El puerto {p_local} está ocupado. ¿Quedó abierto el servidor viejo "
                                  "(servidor_karaoke.py)? Ciérralo y vuelve a intentar.")
                    return False
            ip = ip_actual(cfg)
            if not self.caddy.iniciar(ip, p_https, p_local):
                self.error = self.caddy.error
                return False
            self.encendido = True
            return True

    def apagar(self):
        with self.lock:
            self.encendido = False
            self.caddy.detener()
            servidor.detener()

    def reiniciar(self):
        self.apagar()
        time.sleep(0.5)
        return self.encender()

    def estado(self):
        cfg = self.cfg
        ip = ip_actual(cfg)
        p_local = num(cfg["puerto_local"], 8765)
        p_https = num(cfg["puerto_https"], 8443)

        # Si cambió la IP (otra red), Caddy se vuelve a armar con la nueva
        if self.encendido and ip and self.caddy.ip and ip != self.caddy.ip:
            with self.lock:
                vieja = self.caddy.ip
                if self.caddy.iniciar(ip, p_https, p_local):
                    self.aviso = (f"La IP cambió de {vieja} a {ip}. Vuelve a escanear el código "
                                  "en la tablet y el celular.")
                else:
                    self.error = self.caddy.error

        ok_local, salud = salud_local(p_local) if servidor.activo() else (False, {})
        caddy_vivo = self.caddy.vivo()
        if self.encendido and not caddy_vivo and not self.error:
            self.error = "Caddy se cerró. " + self.caddy.ultimas_lineas(3)
        ok_https = caddy_vivo and salud_https(ip, p_https)

        ahora = time.time()
        if ahora - self._internet[0] > 20:  # no consultar internet a cada rato
            self._internet = (ahora, hay_internet(cfg.get("web_url") or WEB_POR_DEFECTO))

        canciones = contar_canciones(cfg["carpeta_videos"])
        return {
            "encendido": self.encendido,
            "servidor": ok_local,
            "caddy": caddy_vivo,
            "https": ok_https,
            "ip": ip,
            "ips": ips_locales(),
            "ip_manual": cfg.get("ip_manual") or "",
            "puerto": p_https,
            "internet": self._internet[1],
            "canciones": canciones,
            "carpeta_ok": bool(cfg["carpeta_videos"]) and os.path.isdir(cfg["carpeta_videos"]),
            "dispositivos": salud.get("clients", 0) if ok_local else 0,
            "lista_dispositivos": ["este PC" if d in (ip, "127.0.0.1") else d
                                   for d in salud.get("devices", [])] if ok_local else [],
            "error": self.error,
            "aviso": self.aviso,
        }
