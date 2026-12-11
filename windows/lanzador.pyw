"""Abre Retimorph como una app de Windows: arranca el servidor sin consola y lo muestra en una ventana propia
(Edge en modo aplicación). Al cerrar la ventana se apaga el servidor. Si los componentes no están instalados,
corre instalar.cmd primero.

Actualizar desde la app: el servidor baja el instalador nuevo, deja su ruta en actualizacion/pendiente.txt y se
cierra. El lanzador lo ve, corre el instalador en silencio y vuelve a arrancar el servidor en el mismo puerto: la
ventana abierta se recarga sola con la versión nueva."""
import configparser
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser

APP_DIR = os.path.dirname(os.path.abspath(__file__))
PY = os.path.join(APP_DIR, "env", "Scripts", "python.exe")
LOGS = os.path.join(APP_DIR, "logs")
PERFIL = os.path.join(APP_DIR, "perfil-ventana")
PENDIENTE = os.path.join(APP_DIR, "actualizacion", "pendiente.txt")
SIN_CONSOLA = 0x08000000  # CREATE_NO_WINDOW
CONSOLA_NUEVA = 0x00000010  # CREATE_NEW_CONSOLE


def _datos_por_defecto():
    docs = os.path.join(os.path.expanduser("~"), "Documents")
    # instalaciones de antes del cambio de nombre: siguen usando su carpeta si tiene videos o carpetas propias
    viejo = os.path.join(docs, "Reencuadre IA")
    try:
        if os.path.isdir(viejo) and os.listdir(viejo):
            return viejo
    except OSError:
        pass
    return os.path.join(docs, "Retimorph")


def _preparar_datos(d):
    for sub in ("entrada", "salidas", "luts"):
        os.makedirs(os.path.join(d, sub), exist_ok=True)
    return d


def carpeta_datos():
    """Carpeta de los videos: la de config.ini ([rutas] datos = ...) si es una ruta absoluta que se puede usar; si no,
    Documentos\\Retimorph (o la de antes del cambio de nombre)."""
    cfg = configparser.ConfigParser()
    try:
        cfg.read(os.path.join(APP_DIR, "config.ini"), encoding="utf-8")
        d = os.path.expandvars(os.path.expanduser(cfg.get("rutas", "datos", fallback="").strip()))
    except Exception:
        d = ""
    if d:
        if os.path.isabs(d):
            try:
                return _preparar_datos(os.path.normpath(d))
            except OSError:
                pass
        aviso("Retimorph", "La carpeta de videos de config.ini (%s) no se puede usar. Se usa la carpeta de siempre: %s"
              % (d, _datos_por_defecto()))
    return _preparar_datos(_datos_por_defecto())


def aviso(titulo, texto):
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, texto, titulo, 0x40)
    except Exception:
        pass


def puerto_libre(desde=7870):
    for p in range(desde, desde + 60):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise RuntimeError("No hay ningún puerto libre entre %d y %d. Cierre otros programas que usen esos puertos "
                       "o reinicie la PC." % (desde, desde + 59))


def responde(url, espera=1.5):
    """True si hay un servidor HTTP en esa dirección (cualquier respuesta, aunque sea un error, cuenta)."""
    try:
        with urllib.request.urlopen(url + "/api/vivo", timeout=espera) as r:
            return r.status < 500
    except urllib.error.HTTPError as e:
        return e.code < 500
    except Exception:
        return False


def tomado(puerto):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", puerto))
            return False
        except OSError:
            return True


SERVIDORES = os.path.join(LOGS, "servidores")


def copias():
    """Servidores de Retimorph de esta instalación que siguen vivos: [(pid, puerto)] (los anota cada servidor)."""
    out = []
    try:
        import psutil
    except Exception:
        return out
    try:
        nombres = os.listdir(SERVIDORES)
    except OSError:
        return out
    for n in nombres:
        if not n.endswith(".json"):
            continue
        try:
            import json
            e = json.load(open(os.path.join(SERVIDORES, n), encoding="utf-8"))
            if abs(psutil.Process(int(e["pid"])).create_time() - float(e["creado"])) < 2.0:
                out.append((int(e["pid"]), int(e["puerto"])))
        except Exception:
            continue
    return out


_APAGANDO = threading.Lock()


def apagar_todo(srv=None):
    """Cerrar Retimorph = apagar todas sus copias (con sus FFmpeg), no solo la de esta ventana. Si dos hilos lo piden a
    la vez, el segundo espera al primero y después solo apaga lo que haya quedado."""
    with _APAGANDO:
        pids = [p for p, _ in copias()]
        if srv is not None and srv.poll() is None:
            pids.append(srv.pid)
        for pid in set(pids):
            subprocess.call(["taskkill", "/PID", str(pid), "/T", "/F"], creationflags=SIN_CONSOLA,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def cerrar_ventanas():
    """Cierra las ventanas de Retimorph (Edge con el perfil propio de la app; no toca el Edge de siempre)."""
    try:
        for p in _edge_del_perfil():
            try:
                p.kill()
            except Exception:
                continue
    except Exception:
        pass


def ya_abierto(f_puerto, cartel):
    """Dirección del servidor que ya está abierto, si hay uno. Mientras renderiza puede tardar en contestar: si su
    puerto sigue tomado se le dan hasta ~25 s antes de decidir que no está (así no se abre un segundo servidor que
    haga el mismo render a la vez)."""
    vivos = copias()
    if vivos:  # anotado y vivo: es ese, aunque tarde en contestar (si hubiera más de uno, el primero que conteste)
        urls = ["http://127.0.0.1:%d" % p for _, p in reversed(vivos)]
        t0 = time.time()
        while time.time() - t0 < 40:
            for url in urls:
                if responde(url, espera=3):
                    return url
            cartel.texto("Retimorph ya está abierto y ocupado: esperando que conteste… %d s" % int(time.time() - t0))
            time.sleep(1)
            vivos = copias()
            if not vivos:  # se cerró mientras esperaba: se abre uno nuevo
                return None
            urls = ["http://127.0.0.1:%d" % p for _, p in reversed(vivos)]
        # sigue vivo pero no contesta (render muy pesado): se abre la ventana igual; la página carga cuando conteste
        return urls[0]
    try:
        viejo = int(open(f_puerto).read().strip())
    except Exception:
        return None
    url = "http://127.0.0.1:%d" % viejo
    if responde(url):
        return url
    if not tomado(viejo):
        return None
    t0 = time.time()
    while time.time() - t0 < 25:
        cartel.texto("Retimorph ya está abierto y ocupado: esperando que conteste… %d s" % int(time.time() - t0))
        if responde(url, espera=4):
            return url
        time.sleep(1)
    return None


def edge():
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        if base:
            f = os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe")
            if os.path.exists(f):
                return f
    return None


class Cartel:
    """Ventanita de 'Abriendo…' mientras arranca el servidor (tarda unos segundos en cargar PyTorch)."""

    def __init__(self):
        self.tk = None
        try:
            import tkinter as tk
            self.tk = tk.Tk()
            self.tk.title("Retimorph")
            self.tk.geometry("360x110")
            self.tk.resizable(False, False)
            self.tk.configure(bg="#0f1115")
            self.lbl = tk.Label(self.tk, text="Abriendo Retimorph…", fg="#e6e9ef", bg="#0f1115", font=("Segoe UI", 12))
            self.lbl.pack(expand=True)
            ico = os.path.join(APP_DIR, "icono.ico")
            if os.path.exists(ico):
                self.tk.iconbitmap(ico)
            # cerrar el cartel solo lo esconde: la app sigue abriendo
            self.tk.protocol("WM_DELETE_WINDOW", self.tk.withdraw)
            self.tk.update_idletasks()
            self.tk.update()
        except Exception:
            self.tk = None

    def texto(self, t):
        """Cambia el texto y procesa solo los eventos pendientes de esta ventanita (no hay otras ventanas Tk)."""
        if not self.tk:
            return
        try:
            self.lbl.configure(text=t)
            self.tk.update()
        except Exception:
            self.tk = None

    def cerrar(self):
        if self.tk:
            try:
                self.tk.destroy()
            except Exception:
                pass
            self.tk = None


def abrir_ventana(url):
    e = edge()
    if e:
        os.makedirs(PERFIL, exist_ok=True)
        return subprocess.Popen([e, "--app=" + url, "--user-data-dir=" + PERFIL, "--no-first-run",
                                 "--no-default-browser-check", "--window-size=1560,980"])
    webbrowser.open(url)
    return None


def _edge_del_perfil():
    """Procesos de Edge que usan el perfil propio de la app (cualquier ventana de Retimorph, no el Edge de siempre)."""
    import psutil
    out = []
    for p in psutil.process_iter(["name"]):
        try:
            if (p.info["name"] or "").lower() != "msedge.exe":
                continue
            if any(PERFIL.lower() in (a or "").lower() for a in (p.cmdline() or [])):
                out.append(p)
        except Exception:
            continue
    return out


def ventana_abierta():
    """True mientras quede alguna ventana de Retimorph abierta (también las que se abrieron después de la primera):
    se mira si hay procesos de Edge con el perfil de la app. Sin psutil, se usa el 'lockfile' que Edge mantiene
    tomado mientras el perfil está en uso."""
    try:
        return bool(_edge_del_perfil())
    except Exception:  # sin psutil o sin permiso para listar procesos
        pass
    f = os.path.join(PERFIL, "lockfile")
    if not os.path.exists(f):
        return False
    try:
        os.remove(f)
        return False
    except OSError:
        return True


def _huella(ruta):
    import hashlib
    h = hashlib.sha256()
    with open(ruta, "rb") as fh:
        for b in iter(lambda: fh.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest().lower()


def instalar_pendiente():
    """Si el servidor se cerró para actualizar: corre el instalador nuevo en silencio. True si había uno.
    Solo corre un Retimorph-Setup-*.exe de la carpeta actualizacion y, si el servidor dejó la huella SHA-256 que
    verificó al bajarlo (pendiente.sha256), solo si el archivo sigue coincidiendo."""
    try:
        exe = open(PENDIENTE, encoding="utf-8").read().strip()
    except OSError:
        return False
    f_huella = os.path.join(os.path.dirname(PENDIENTE), "pendiente.sha256")
    try:
        huella = open(f_huella, encoding="utf-8").read().strip().lower()
    except OSError:
        huella = ""
    for f in (PENDIENTE, f_huella):
        try:
            os.remove(f)
        except OSError:
            pass
    if not exe or not os.path.exists(exe):
        return False
    carpeta = os.path.normcase(os.path.realpath(os.path.dirname(PENDIENTE)))
    nombre = os.path.basename(exe)
    if (os.path.normcase(os.path.dirname(os.path.realpath(exe))) != carpeta or not nombre.lower().startswith("retimorph-setup-")
            or not nombre.lower().endswith(".exe")):
        aviso("Retimorph", "Se ignoró una actualización con un archivo fuera de lugar: %s" % exe)
        return False
    if huella and _huella(exe) != huella:
        aviso("Retimorph", "El instalador de la actualización cambió desde que se bajó: no se instala. Probá "
              "actualizar de nuevo.")
        try:
            os.remove(exe)
        except OSError:
            pass
        return False
    time.sleep(1.0)
    try:
        subprocess.call([exe, "/S"], cwd=os.path.dirname(exe))
    except Exception as e:
        aviso("Retimorph", "No se pudo instalar la actualización: %s" % e)
    try:
        os.remove(exe)
    except OSError:
        pass
    return True


def limpiar_actualizaciones():
    """Instaladores que quedaron de actualizaciones anteriores (si no hay una pendiente)."""
    d = os.path.dirname(PENDIENTE)
    if os.path.exists(PENDIENTE) or not os.path.isdir(d):
        return
    for n in os.listdir(d):
        if n.lower().endswith((".exe", ".part", ".sha256")):
            try:
                os.remove(os.path.join(d, n))
            except OSError:
                pass


def main():
    os.makedirs(LOGS, exist_ok=True)
    if not (os.path.exists(PY) and os.path.exists(os.path.join(APP_DIR, "env", ".instalado"))):
        subprocess.call(["cmd", "/c", os.path.join(APP_DIR, "instalar.cmd")], cwd=APP_DIR, creationflags=CONSOLA_NUEVA)
        if not os.path.exists(os.path.join(APP_DIR, "env", ".instalado")):
            aviso("Retimorph", "Faltan componentes. Corré \"Reparar instalación\" desde el menú Inicio.")
            return
    # si ya hay uno abierto, solo se abre otra ventana
    f_puerto = os.path.join(LOGS, "puerto.txt")
    cartel = Cartel()
    url_viejo = ya_abierto(f_puerto, cartel)
    if url_viejo:
        cartel.cerrar()
        abrir_ventana(url_viejo)
        return
    limpiar_actualizaciones()  # recién acá: no hay otra copia que pueda estar bajando una actualización
    port = puerto_libre()
    url = "http://127.0.0.1:%d" % port
    env = dict(os.environ, PORT=str(port), REENCUADRE_DATOS=carpeta_datos(), PYTHONUTF8="1", PYTHONIOENCODING="utf-8",
               PYTHONUNBUFFERED="1")
    ruta_log = os.path.join(LOGS, "servidor.log")
    try:  # se agrega al registro anterior (sirve para ver por qué se frenó un render); si es muy grande, se rota
        if os.path.getsize(ruta_log) > 5_000_000:  # y se guardan los dos anteriores
            ant1, ant2 = os.path.join(LOGS, "servidor.anterior.log"), os.path.join(LOGS, "servidor.anterior.2.log")
            if os.path.exists(ant1):
                os.replace(ant1, ant2)
            os.replace(ruta_log, ant1)
    except OSError:
        pass
    log = open(ruta_log, "a", encoding="utf-8", errors="replace")
    log.write("\n==== %s\n" % time.strftime("%Y-%m-%d %H:%M:%S"))
    log.flush()
    env["REENCUADRE_LANZADOR"] = "1"

    def arrancar():
        return subprocess.Popen([PY, os.path.join(APP_DIR, "app", "server.py")], cwd=APP_DIR, env=env, stdout=log,
                                stderr=subprocess.STDOUT, creationflags=SIN_CONSOLA)

    srv = arrancar()
    estado = {"srv": srv, "abierta": False}
    fin = threading.Event()
    candado = threading.Lock()  # protege estado["srv"] y el registro entre este hilo y el que vigila

    def vigilar():
        """Si el servidor se cierra para actualizarse, instala y lo vuelve a arrancar (la ventana sigue abierta). Si
        se cerró con el botón ⏻ (código 4), cierra también las ventanas."""
        while not fin.is_set():
            with candado:
                actual = estado["srv"]
            if actual.poll() is not None:
                if actual.returncode == 4:
                    apagar_todo()
                    cerrar_ventanas()
                    return
                if instalar_pendiente():
                    with candado:
                        if fin.is_set():  # se cerró la ventana mientras se instalaba: no se arranca otro servidor
                            return
                        log.write("\n==== %s actualizado\n" % time.strftime("%Y-%m-%d %H:%M:%S"))
                        log.flush()
                        estado["srv"] = arrancar()
                    continue
                return
            fin.wait(1.0)

    hilo = threading.Thread(target=vigilar, daemon=True)

    try:
        t0 = time.time()
        while not responde(url):
            if srv.poll() is not None and srv.returncode == 3:  # ya había otra copia abierta: se usa esa
                vivos = copias()
                cartel.cerrar()
                log.close()
                if vivos:
                    abrir_ventana("http://127.0.0.1:%d" % vivos[-1][1])
                return
            if srv.poll() is not None:
                cartel.cerrar()
                log.close()
                cola = open(os.path.join(LOGS, "servidor.log"), encoding="utf-8", errors="replace").read()[-1500:]
                aviso("Retimorph no pudo arrancar", cola or "El servidor se cerró. Probá \"Reparar instalación\".")
                return
            if time.time() - t0 > 240:
                cartel.cerrar()
                aviso("Retimorph", "El servidor tarda demasiado en arrancar. Mirá logs\\servidor.log en la carpeta de la app.")
                return
            cartel.texto("Abriendo Retimorph… %d s" % int(time.time() - t0))
            time.sleep(0.4)
        with open(f_puerto, "w") as fh:
            fh.write(str(port))
        estado["abierta"] = True
        cartel.cerrar()
        hilo.start()
        ventana = abrir_ventana(url)
        if ventana is not None:
            ventana.wait()
            time.sleep(2)
            while ventana_abierta():
                time.sleep(2)
        else:
            # sin Edge: queda abierto en el navegador; una ventanita permite cerrar la app
            try:
                import tkinter as tk
                r = tk.Tk()
                r.title("Retimorph")
                r.geometry("380x120")
                tk.Label(r, text="Retimorph está abierto en el navegador:\n" + url + "\n\nCerrá esta ventana para salir.",
                         font=("Segoe UI", 10)).pack(expand=True)
                r.mainloop()
            except Exception:
                estado["srv"].wait()
    finally:
        with candado:  # desde acá el hilo que vigila ya no arranca servidores ni escribe el registro
            fin.set()
        if hilo.is_alive():
            hilo.join(timeout=5)
        if estado["abierta"]:
            try:
                os.remove(f_puerto)
            except Exception:
                pass
            apagar_todo(estado["srv"])  # cerrar la (última) ventana apaga todas las copias, no solo esta
        elif estado["srv"].poll() is None:  # no llegó a abrir: solo el servidor de este intento
            subprocess.call(["taskkill", "/PID", str(estado["srv"].pid), "/T", "/F"], creationflags=SIN_CONSOLA,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            log.close()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        aviso("Retimorph", "Error al abrir: %s" % e)
        sys.exit(1)
