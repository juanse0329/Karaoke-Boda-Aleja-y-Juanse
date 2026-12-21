"""Ventana del lanzador (pywebview). La interfaz está en ui/ y llama a la clase Api."""

import atexit
import os
import socket
import sys
import threading
import webbrowser

from . import VERSION, nucleo


class Api:
    """Todo lo que la pantalla puede pedir. Los atributos internos llevan _ para que
    pywebview no los exponga."""

    def __init__(self, karaoke):
        self._k = karaoke
        self._ventana = None

    # --- información
    def info(self):
        cfg = dict(self._k.cfg)
        if not cfg.get("configurado"):
            for clave, valor in nucleo.sugerir_carpetas().items():
                cfg[clave] = cfg.get(clave) or valor
        return {"version": VERSION, "config": cfg, "datos": nucleo.carpeta_datos()}

    def estado(self):
        return self._k.estado()

    def contar(self, carpeta):
        return {"canciones": nucleo.contar_canciones(carpeta),
                "existe": bool(carpeta) and os.path.isdir(carpeta),
                "miniaturas": nucleo.miniaturas_para(carpeta)}

    def codigos(self):
        ip = nucleo.ip_actual(self._k.cfg)
        if not ip:
            return {"ip": ""}
        salida = {"ip": ip, "puerto": nucleo.num(self._k.cfg["puerto_https"], 8443)}
        for vista in ("guest", "admin"):
            url = nucleo.url_vista(self._k.cfg, ip, vista)
            salida[vista] = {"url": url, "svg": nucleo.qr_svg(url)}
        cert = f"https://{ip}:{salida['puerto']}/"
        salida["certificado"] = {"url": cert, "svg": nucleo.qr_svg(cert)}
        return salida

    # --- configuración
    def elegir_carpeta(self, inicial=""):
        import webview

        tipo = getattr(getattr(webview, "FileDialog", None), "FOLDER", None)
        if tipo is None:
            tipo = webview.FOLDER_DIALOG
        inicio = inicial if inicial and os.path.isdir(inicial) else ""
        res = self._ventana.create_file_dialog(tipo, directory=inicio)
        if not res:
            return ""
        return res[0] if isinstance(res, (list, tuple)) else str(res)

    def guardar(self, cambios):
        cfg = dict(self._k.cfg)
        cfg.update(cambios or {})
        cfg["puerto_https"] = nucleo.num(cfg.get("puerto_https"), 8443)
        cfg["puerto_local"] = nucleo.num(cfg.get("puerto_local"), 8765)
        ip = str(cfg.get("ip_manual") or "").strip()
        cfg["ip_manual"] = ip if nucleo.es_ipv4(ip) else ""
        cfg["evento"] = str(cfg.get("evento") or "Karaoke").strip()[:60] or "Karaoke"
        cfg["configurado"] = True
        antes = dict(self._k.cfg)
        nucleo.guardar_config(cfg)
        self._k.recargar()
        # Si cambió algo de red con todo encendido, se reinicia
        red = ("puerto_https", "puerto_local", "ip_manual")
        if self._k.encendido and any(antes.get(c) != self._k.cfg.get(c) for c in red):
            self._k.reiniciar()
        return {"ok": True, "config": self._k.cfg}

    # --- servidores
    def encender(self):
        ok = self._k.encender()
        return {"ok": ok, "error": self._k.error}

    def apagar(self):
        self._k.apagar()
        return {"ok": True}

    def reiniciar(self):
        ok = self._k.reiniciar()
        return {"ok": ok, "error": self._k.error}

    def limpiar_aviso(self):
        self._k.aviso = ""
        self._k.error = ""
        return True

    # --- pantallas
    def iniciar_karaoke(self, vista="tv"):
        if not self._k.encendido and not self._k.encender():
            return {"ok": False, "error": self._k.error}
        ip = nucleo.ip_actual(self._k.cfg)
        url = nucleo.url_vista(self._k.cfg, ip, vista)
        nav = nucleo.abrir_pantalla(url, vista, kiosco=bool(self._k.cfg.get("tv_modo_kiosco", True)))
        return {"ok": True, "url": url, "navegador": nav}

    def abrir_enlace(self, url):
        if str(url).startswith(("https://", "http://")):
            webbrowser.open(url)
        return True

    def abrir_datos(self):
        if nucleo.ES_WINDOWS:
            os.startfile(nucleo.carpeta_datos())  # noqa: S606 - carpeta propia
        return True

    def copiar(self, texto):
        try:
            import subprocess

            subprocess.run(["clip"], input=str(texto).encode("utf-16-le"), check=False,
                           creationflags=nucleo.SIN_VENTANA)
            return True
        except OSError:
            return False

    def actualizacion(self):
        return nucleo.buscar_actualizacion()


def _instancia_unica():
    """Evita abrir dos lanzadores a la vez (pelearían por los puertos)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", 47653))
        s.listen(1)
        return s
    except OSError:
        s.close()
        return None


def _aviso_ya_abierto():
    if nucleo.ES_WINDOWS:
        import ctypes

        ctypes.windll.user32.MessageBoxW(0, "El lanzador del karaoke ya está abierto.", "Karaoke", 0x40)
    else:
        print("El lanzador ya está abierto.")


def main():
    import webview

    candado = _instancia_unica()
    if candado is None:
        _aviso_ya_abierto()
        return 0

    karaoke = nucleo.Karaoke()
    api = Api(karaoke)
    atexit.register(karaoke.apagar)

    ui = os.path.join(nucleo.carpeta_recursos(), "ui", "index.html")
    ventana = webview.create_window(
        f"Karaoke · Lanzador {VERSION}", url=ui, js_api=api,
        width=1080, height=760, min_size=(880, 640), background_color="#F7F7F2",
    )
    api._ventana = ventana

    def al_cerrar():
        threading.Thread(target=karaoke.apagar, daemon=True).start()

    ventana.events.closing += al_cerrar
    webview.start(debug="--debug" in sys.argv)
    karaoke.apagar()
    candado.close()
    return 0
