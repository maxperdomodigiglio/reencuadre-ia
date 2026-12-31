"""Retimorph — servidor local (FastAPI) + editor web.

Abrí la URL que muestra la terminal (Pinokio la abre con "Abrir Retimorph").
"""
import atexit
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import uuid

APP = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(APP)
sys.path.insert(0, APP)

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response, StreamingResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

import numpy as np  # noqa: E402

from motor import actividad, actualizar, analisis, instancias, color, correccion, encuadre, ffm, geometria, giro, gpu, lente, modelos, render, secuencia, tiempo  # noqa: E402

# Windows: sin ventana propia (app instalada) Windows nos pasaría a "modo eficiencia" y todo iría más lento
ffm.sin_ahorro()

# carpetas del usuario: junto a la app (Pinokio) o donde diga REENCUADRE_DATOS (instalador de Windows: Documentos)
DATOS = os.environ.get("REENCUADRE_DATOS") or RAIZ
PROY = os.path.join(RAIZ, "proyectos")
SECS = os.path.join(RAIZ, "secuencias")  # varios proyectos unidos en un video final
SALIDAS = os.path.join(DATOS, "salidas")
ENTRADA = os.path.join(DATOS, "entrada")
LUTS = os.path.join(DATOS, "luts")
for d in (PROY, SECS, SALIDAS, ENTRADA, LUTS):
    os.makedirs(d, exist_ok=True)


def _limpiar_salidas():
    """Restos de renders cortados por un apagón (al arrancar no hay ninguno en curso): .tmp sin índice, que no se
    pueden abrir, y sus .log. Lo hecho de esos renders queda en las partes de cada proyecto."""
    for f in os.listdir(SALIDAS):
        if re.search(r"\.tmp\.(mp4|mov)$|\.(mp4|mov)\.log$", f, re.I):
            try:
                os.remove(os.path.join(SALIDAS, f))
            except Exception:
                pass


_limpiar_salidas()

EXT_VIDEO = (".mp4", ".mov", ".mkv", ".avi", ".m4v", ".mts", ".m2ts", ".webm", ".lrv", ".insv")
EXT_SALIDA = (".mp4", ".mov")
VERSION = "1.14.0"
# versión del motor de render: entra en la firma de las partes ya renderizadas (para retomar un render cortado). Se
# cambia solo cuando cambia cómo sale el video; así actualizar la app no tira lo que ya estaba hecho. (1.8.2: el
# optical flow a escala de salida cambia apenas los cuadros intermedios; no alcanza para tirar partes hechas.)
MOTOR_RENDER = "1.14.0"  # 1.14.0: deformación con puntos (no se mezclan partes de antes)


def _firma_motor():
    """Motor + optical flow elegido (si alguien cambia a RIFE 4.26, las partes hechas con 4.9 no se mezclan)."""
    return MOTOR_RENDER + ("" if modelos.RIFE == "rife49.pth" else "+" + modelos.RIFE)

DETECCION = 2  # versión de la detección de giroscopio/lente (al subirla se re-detecta en proyectos viejos)
N_LUT = 41

app = FastAPI(title="Retimorph")
_ULTIMO = [time.time()]  # último pedido del editor (para apagarse solo en la app de Mac)


@app.middleware("http")
async def _actividad(request, call_next):
    _ULTIMO[0] = time.time()
    r = await call_next(request)
    ruta = request.url.path
    if request.method == "GET" and not ruta.startswith(("/api/", "/salidas/")) and "cache-control" not in r.headers:
        # la interfaz (html, js, css) se revalida siempre: si no, después de actualizar el navegador muestra la vieja
        r.headers["Cache-Control"] = "no-cache"
    return r


# ---------------------------------------------------------------- acceso desde la red (iPad, celular)
# El servidor escucha siempre en 127.0.0.1. Si se activa el acceso desde la red, además escucha en las IP locales
# de la PC (WiFi o cable), en el mismo puerto. Solo entran direcciones de red privada (nunca desde internet) y con
# la clave que va adentro del código QR; la clave queda guardada en una cookie del dispositivo.
RED_CFG = os.path.join(RAIZ, "red.json")
PREFS = os.path.join(RAIZ, "preferencias.json")  # idioma de la interfaz (vale para la PC y el iPad)
PUERTO = [0]
_RED = {"server": None, "hilo": None, "socks": [], "ips": [], "error": None, "cfg": None}
COOKIE_RED = "reencuadre_clave"

_PAGINA_RED = """<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Retimorph</title><body style="background:#0f1115;color:#e8eaee;font:17px/1.5 system-ui,sans-serif;display:grid;place-items:center;
min-height:90vh;margin:0;padding:24px;text-align:center"><div style="max-width:440px"><h2>Retimorph</h2><p>%s</p></div></body></html>"""


def _prefs():
    try:
        p = json.load(open(PREFS, encoding="utf-8"))
        return p if isinstance(p, dict) else {}
    except Exception:
        return {}


def _idioma():
    return "en" if _prefs().get("idioma") == "en" else "es"


# página que ve un dispositivo de la red que todavía no puede entrar (en el idioma elegido en la PC)
_TEXTOS_RED = {
    "apagado": ("El acceso desde otros dispositivos está apagado. Activalo en la PC con el botón <b>📱 iPad</b>.",
                "Access from other devices is off. Turn it on from the computer with the <b>📱 iPad</b> button."),
    "clave": ("La clave no es válida (puede haber cambiado). Escaneá de nuevo el código QR que muestra la PC en <b>📱 iPad</b>.",
              "The key is not valid (it may have changed). Scan again the QR code shown on the computer under <b>📱 iPad</b>."),
    "qr": ("Para entrar desde este dispositivo, escaneá con la cámara el código QR que muestra Retimorph en la PC (botón <b>📱 iPad</b>).",
           "To use this device, scan with its camera the QR code that Retimorph shows on the computer (<b>📱 iPad</b> button)."),
}


def _pagina_red(clave, estado):
    return HTMLResponse(_PAGINA_RED % _TEXTOS_RED[clave][1 if _idioma() == "en" else 0], status_code=estado)


def _red_cfg():
    c = _RED["cfg"]
    if c is None:
        try:
            c = json.load(open(RED_CFG, encoding="utf-8"))
        except Exception:
            c = {}
        if not c.get("clave"):
            c["clave"] = secrets.token_urlsafe(12)
        c["activo"] = bool(c.get("activo"))
        _RED["cfg"] = c
        _red_guardar()
    return c


def _red_guardar():
    tmp = RED_CFG + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(_RED["cfg"], f)
    os.replace(tmp, RED_CFG)


def _ip(host):
    try:
        a = ipaddress.ip_address((host or "").split("%")[0])
    except ValueError:
        return None
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return a


def _es_local(host):
    a = _ip(host)
    return a is not None and a.is_loopback


def _es_privada(host):
    a = _ip(host)
    return a is not None and (a.is_private or a.is_link_local) and not a.is_loopback


def ips_locales():
    """IP de la PC en la red local (primero la de la salida a internet)."""
    cand = []
    for destino in ("192.168.255.255", "10.255.255.255", "8.8.8.8"):
        try:
            u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            u.connect((destino, 1))  # UDP: no manda nada, solo elige la interfaz
            cand.append(u.getsockname()[0])
            u.close()
        except OSError:
            pass
    try:
        cand += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    out = []
    for ip in cand:
        a = _ip(ip)
        if a and a.version == 4 and a.is_private and not a.is_loopback and not a.is_link_local and ip not in out:
            out.append(ip)
    return out


def _red_iniciar():
    import uvicorn
    _red_parar()
    socks, ok, errs = [], [], []
    for ip in ips_locales():
        so = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            so.bind((ip, PUERTO[0]))
            socks.append(so)
            ok.append(ip)
        except OSError as e:
            so.close()
            errs.append("%s: %s" % (ip, e))
    if not socks:
        _RED["error"] = "; ".join(errs) or "No encontré una red local: conectá la PC al WiFi o por cable."
        return False
    srv = uvicorn.Server(uvicorn.Config(app, log_level="warning", lifespan="off"))
    hilo = threading.Thread(target=srv.run, kwargs={"sockets": socks}, daemon=True, name="red")
    hilo.start()
    _RED.update(server=srv, hilo=hilo, socks=socks, ips=ok, error="; ".join(errs) or None)
    print("Acceso desde la red: %s" % ", ".join("http://%s:%d" % (ip, PUERTO[0]) for ip in ok), flush=True)
    return True


def _red_parar():
    srv, hilo = _RED["server"], _RED["hilo"]
    if srv is not None:
        srv.should_exit = True
        if hilo is not None:
            hilo.join(timeout=8)
    for so in _RED["socks"]:
        try:
            so.close()
        except OSError:
            pass
    _RED.update(server=None, hilo=None, socks=[], ips=[], error=None)


@app.middleware("http")
async def _acceso_red(request, call_next):
    host = request.client.host if request.client else ""
    if _es_local(host) or host == "testclient":
        return await call_next(request)
    cfg = _red_cfg()
    if _RED["server"] is None or not cfg["activo"] or not _es_privada(host):
        return _pagina_red("apagado", 403)
    clave = request.query_params.get("clave")
    if clave is not None:
        if not secrets.compare_digest(clave, cfg["clave"]):
            return _pagina_red("clave", 401)
        r = RedirectResponse(url=request.url.path or "/", status_code=303)
        r.set_cookie(COOKIE_RED, cfg["clave"], max_age=365 * 86400, httponly=True, samesite="lax")
        return r
    if not secrets.compare_digest(request.cookies.get(COOKIE_RED, ""), cfg["clave"]):
        return _pagina_red("qr", 401)
    return await call_next(request)


def _autoapagar(segundos):
    """App de Mac: el servidor corre en segundo plano; se apaga solo si nadie usa el editor y no hay trabajos."""
    while True:
        time.sleep(20)
        ocupado = any(j.get("estado") in ("corriendo", "en cola") for j in TRABAJOS.values())
        if ocupado:
            _ULTIMO[0] = time.time()
        elif time.time() - _ULTIMO[0] > segundos:
            print("Sin uso hace %d s: el servidor se apaga." % segundos, flush=True)
            os._exit(0)


# ------------------------------------------------------------------ proyectos
def _pdir(pid):
    if not re.fullmatch(r"[a-z0-9]{8,32}", pid or ""):
        raise HTTPException(404, "Proyecto inválido")
    d = os.path.join(PROY, pid)
    if not os.path.isdir(d):
        raise HTTPException(404, "No existe el proyecto")
    return d


def _leer(pid):
    with open(os.path.join(_pdir(pid), "proyecto.json"), encoding="utf-8") as fh:
        return json.load(fh)


_guardar_lock = threading.Lock()


def _guardar(p):
    with _guardar_lock:
        d = os.path.join(PROY, p["id"])
        tmp = os.path.join(d, "proyecto.json.tmp")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(p, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, os.path.join(d, "proyecto.json"))


_datos = {}  # pid -> (mtime, analisis, muestras, cache)


def _analisis(pid):
    d = _pdir(pid)
    fa = os.path.join(d, "analisis.json")
    if not os.path.exists(fa):
        raise HTTPException(409, "El video todavía no está analizado")
    mt = os.path.getmtime(fa)
    c = _datos.get(pid)
    if not c or c[0] != mt:
        with open(fa) as fh:
            ana = json.load(fh)
        with open(os.path.join(d, "muestras.json")) as fh:
            mu = json.load(fh)
        c = (mt, ana, mu, {})
        _datos[pid] = c
    return c[1], c[2], c[3]


def _nuevo_proyecto(ruta, nombre, copiado):
    inf = ffm.info(ruta)
    pid = uuid.uuid4().hex[:12]
    d = os.path.join(PROY, pid)
    os.makedirs(d)
    p = {"id": pid, "nombre": nombre, "fuente": ruta, "copiado": copiado, "creado": time.time(), "info": inf,
         "estado": "nuevo", "edicion": {"aspecto": "9:16", "tomas": {}, "cambios": [], "anclas": [], "recortes": [],
                                        "color": dict(color.DEF_COLOR)},
         "correccion": geometria.completar({}), "giro": None, "giro_sinc": None, "lente_video": None,
         "deteccion": DETECCION}
    correccion.detectar(p, ruta, d)
    _guardar(p)
    return p


def _corr(p):
    return geometria.completar(p.get("correccion"))


_geos = {}
_geos_lock = threading.Lock()


def _geo_cache(clave, fabrica):
    with _geos_lock:
        if clave in _geos:
            return _geos[clave]
    g = fabrica()
    with _geos_lock:
        _geos[clave] = g
        while len(_geos) > 6:
            _geos.pop(next(iter(_geos)))
    return g


def _geo_analisis(pid, p, ana):
    """Geometría con la que se analizó (la usa el editor y el render)."""
    inst = ana.get("instantanea")
    if not inst:
        return None
    return _geo_cache(("ana", pid, inst["firma"], inst["n"]),
                      lambda: correccion.construir(inst, p["info"], _pdir(pid)))


def _geo_actual(pid, p):
    """Geometría con la corrección que está configurada ahora (vista previa de la corrección)."""
    corr = _corr(p)
    inst = correccion.instantanea(p, corr, p["info"], correccion.n_estimado(p))
    return _geo_cache(("act", pid, inst["firma"], inst["n"], json.dumps(corr, sort_keys=True)),
                      lambda: correccion.construir(inst, p["info"], _pdir(pid)) or geometria.Geometria(
                          p["info"], corr, correccion.lente_para(p, corr, p["info"])))


def _analisis_previo(pid, p):
    """Lo que hace falta del análisis anterior para pasar los sujetos elegidos a la nueva numeración."""
    try:
        with open(os.path.join(_pdir(pid), "analisis.json"), encoding="utf-8") as fh:
            ana = json.load(fh)
        with open(os.path.join(_pdir(pid), "muestras.json"), encoding="utf-8") as fh:
            mu = json.load(fh)
        inf = _inf_c(p, ana)
        return (ana["paso"], float(p["info"]["fps"]), float(inf["ancho"]), float(inf["alto"]), mu)
    except Exception:
        return None


def _remapear_sujetos(pid, p, previo):
    if not previo:
        return
    try:
        ed = p.get("edicion") or {}
        if not ed.get("cambios") and not any(isinstance(c, dict) and c.get("sujeto") is not None
                                             for c in (ed.get("tomas") or {}).values()):
            return
        nuevo = _analisis_previo(pid, p)
        if nuevo:
            n = encuadre.remapear_sujetos(ed, previo, nuevo)
            if n:
                print("Análisis nuevo: %d sujetos elegidos pasados a la nueva numeración" % n, flush=True)
    except Exception as e:
        print("No se pudieron pasar los sujetos elegidos al análisis nuevo:", e, flush=True)


def _inf_c(p, ana):
    g = ana.get("geo") or {}
    if g.get("corregido"):
        return dict(p["info"], ancho=g["ancho"], alto=g["alto"])
    return p["info"]


@app.get("/api/sistema")
def sistema(request: Request):
    remoto = not _es_local(request.client.host if request.client else "")
    return {"version": VERSION, "remoto": remoto, "gpu": modelos.info_gpu(), "instalada": bool(os.environ.get("REENCUADRE_DATOS")), "encoders": ffm.encoders(), "ffmpeg": ffm.version(),
            "carpetas": {"entrada": ENTRADA, "salidas": SALIDAS, "luts": LUTS},
            "espacios": [[k, v[0]] for k, v in color.ESPACIOS.items()],
            "formatos": [[k, v["nombre"]] for k, v in render.FORMATOS.items()]}


ACENTOS = ("verde", "cian", "azul", "violeta", "rosa", "naranja", "ambar")


def _apariencia():
    p = _prefs()
    tema = p.get("tema") if p.get("tema") in ("oscuro", "claro") else "oscuro"
    acento = p.get("acento") if p.get("acento") in ACENTOS else "verde"
    return {"tema": tema, "acento": acento}


@app.get("/api/preferencias")
def ver_preferencias():
    return {"idioma": _idioma(), **_apariencia()}


@app.put("/api/preferencias")
def guardar_preferencias(datos: dict = Body(...)):
    p = _prefs()
    if "idioma" in datos:
        p["idioma"] = "en" if datos["idioma"] == "en" else "es"
    # apariencia de la interfaz: fondo claro u oscuro y color de acento
    if datos.get("tema") in ("oscuro", "claro"):
        p["tema"] = datos["tema"]
    if datos.get("acento") in ACENTOS:
        p["acento"] = datos["acento"]
    tmp = PREFS + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(p, fh)
    os.replace(tmp, PREFS)
    return {"idioma": _idioma(), **_apariencia()}


def _todos_proyectos():
    out = []
    for pid in os.listdir(PROY):
        f = os.path.join(PROY, pid, "proyecto.json")
        if os.path.exists(f):
            try:
                with open(f, encoding="utf-8") as fh:
                    out.append(json.load(fh))
            except Exception:
                pass
    return out


@app.get("/api/entrada")
def listar_entrada():
    ya = {os.path.normcase(os.path.abspath(p["fuente"])): p["id"] for p in _todos_proyectos()}
    out = []
    for f in sorted(os.listdir(ENTRADA)):
        if f.lower().endswith(EXT_VIDEO):
            fp = os.path.join(ENTRADA, f)
            out.append({"nombre": f, "ruta": fp, "mb": round(os.path.getsize(fp) / 2 ** 20, 1),
                        "proyecto": ya.get(os.path.normcase(os.path.abspath(fp)))})
    return out


def _analisis_huerfano(p):
    """Un clip que quedó «analizando» porque se cortó la luz o se cerró la app a mitad: vuelve a su estado real."""
    if p.get("estado") != "analizando":
        return p
    if any(j["proyecto"] == p["id"] and j["tipo"] == "analizar" and j["estado"] in ("corriendo", "en cola") for j in list(TRABAJOS.values())):
        return p
    if any(e["pid"] != os.getpid() for e in instancias.listar(RAIZ)):
        return p  # otra copia abierta: puede estar analizándolo ella
    p["estado"] = "listo" if os.path.exists(os.path.join(_pdir(p["id"]), "analisis.json")) else "nuevo"
    try:
        _guardar(p)
    except Exception:
        pass
    return p


@app.get("/api/proyectos")
def listar():
    out = []
    for p in _todos_proyectos():
        p = _analisis_huerfano(p)
        inf = p["info"]
        out.append({"id": p["id"], "nombre": p["nombre"], "estado": p["estado"], "creado": p["creado"],
                    "duracion": inf["duracion"], "carpeta": p.get("carpeta") or "", "ancho": inf.get("ancho"),
                    "alto": inf.get("alto"), "fps": inf.get("fps"), "giro": bool(p.get("giro")),
                    "falta": not os.path.exists(p["fuente"])})
    return sorted(out, key=lambda x: -x["creado"])


# ------------------------------------------------------------------ biblioteca: carpetas de clips
CARPETAS = os.path.join(RAIZ, "carpetas.json")


def _carpetas_guardadas():
    try:
        with open(CARPETAS, encoding="utf-8") as fh:
            return [str(c) for c in json.load(fh) if str(c).strip()]
    except Exception:
        return []


def _guardar_carpetas(lista):
    lista = sorted({c.strip()[:60] for c in lista if c and c.strip()}, key=str.lower)
    with _guardar_lock:
        with open(CARPETAS + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(lista, fh, ensure_ascii=False)
        os.replace(CARPETAS + ".tmp", CARPETAS)
    return lista


def _nombre_carpeta(c):
    return re.sub(r"\s+", " ", str(c or "")).strip()[:60]


@app.get("/api/carpetas")
def listar_carpetas():
    usadas = {p.get("carpeta") for p in _todos_proyectos() if p.get("carpeta")}
    usadas |= {s.get("carpeta") for s in _todas_secuencias() if s.get("carpeta")}
    return sorted(set(_carpetas_guardadas()) | usadas, key=str.lower)


@app.post("/api/carpetas")
def crear_carpeta(datos: dict = Body(...)):
    c = _nombre_carpeta(datos.get("nombre"))
    if not c:
        raise HTTPException(400, "Poné un nombre para la carpeta")
    return _guardar_carpetas(_carpetas_guardadas() + [c])


@app.put("/api/carpetas")
def renombrar_carpeta(datos: dict = Body(...)):
    viejo, nuevo = _nombre_carpeta(datos.get("viejo")), _nombre_carpeta(datos.get("nuevo"))
    if not viejo or not nuevo:
        raise HTTPException(400, "Falta el nombre")
    for p in _todos_proyectos():
        if p.get("carpeta") == viejo:
            p["carpeta"] = nuevo
            _guardar(p)
    for sq in _todas_secuencias():
        if sq.get("carpeta") == viejo:
            sq["carpeta"] = nuevo
            _guardar_sec(sq)
    return _guardar_carpetas([nuevo if c == viejo else c for c in _carpetas_guardadas()] + [nuevo])


@app.delete("/api/carpetas")
def borrar_carpeta(nombre: str):
    """Borra la carpeta, no los clips: quedan en 'Sin carpeta'."""
    c = _nombre_carpeta(nombre)
    for p in _todos_proyectos():
        if p.get("carpeta") == c:
            p["carpeta"] = ""
            _guardar(p)
    for sq in _todas_secuencias():
        if sq.get("carpeta") == c:
            sq["carpeta"] = ""
            _guardar_sec(sq)
    return _guardar_carpetas([x for x in _carpetas_guardadas() if x != c])


@app.post("/api/proyectos/mover")
def mover_proyectos(datos: dict = Body(...)):
    c = _nombre_carpeta(datos.get("carpeta"))
    n = 0
    for pid in datos.get("ids") or []:
        try:
            p = _leer(pid)
        except HTTPException:
            continue
        p["carpeta"] = c
        _guardar(p)
        n += 1
    if c:
        _guardar_carpetas(_carpetas_guardadas() + [c])
    return {"movidos": n}


@app.post("/api/proyectos/analizar")
def analizar_varios(datos: dict = Body(...)):
    """Pone en cola el análisis de varios clips (uno detrás de otro, con la corrección que tenga cada uno)."""
    out = []
    for pid in datos.get("ids") or []:
        try:
            p = _leer(pid)
        except HTTPException:
            continue
        if p["estado"] == "listo" and not datos.get("rehacer"):
            continue
        out.append(analizar(pid))
    return out


@app.get("/api/proyectos/{pid}/portada.jpg")
def portada(pid: str):
    """Miniatura para la biblioteca (un cuadro al 10 % del clip, 320 px), guardada para no decodificar cada vez."""
    p = _leer(pid)
    f = os.path.join(_pdir(pid), "portada.jpg")
    if not os.path.exists(f):
        inf = p["info"]
        aw = 320
        ah = int(round(aw * inf["alto"] / inf["ancho"] / 2)) * 2
        t = min(max(0.0, inf["duracion"] * 0.1), max(0.0, inf["duracion"] - 0.2))
        try:
            b = next(ffm.leer(p["fuente"], aw, ah, "bgr24", inicio=t or None, cuadros=1))
        except StopIteration:
            raise HTTPException(404, "No hay cuadro")
        except Exception as e:
            raise HTTPException(404, "No pude leer el video: %s" % e)
        import cv2
        ok, buf = cv2.imencode(".jpg", np.frombuffer(b, np.uint8).reshape(ah, aw, 3), [cv2.IMWRITE_JPEG_QUALITY, 82])
        if not ok:
            raise HTTPException(500)
        with open(f + ".tmp", "wb") as fh:
            fh.write(buf.tobytes())
        os.replace(f + ".tmp", f)
    return FileResponse(f, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


def _importar(ruta, carpeta):
    p = _nuevo_proyecto(os.path.abspath(ruta), os.path.basename(ruta), False)
    if carpeta:
        p["carpeta"] = carpeta
        _guardar(p)
        _guardar_carpetas(_carpetas_guardadas() + [carpeta])
    return p


@app.post("/api/proyectos/ruta")
async def crear_desde_ruta(req: Request):
    """Un video, o una carpeta entera (todos sus videos, sin subcarpetas: van a una carpeta con ese nombre)."""
    body = await req.json()
    ruta = (body.get("ruta") or "").strip().strip('"').strip("'")
    carpeta = _nombre_carpeta(body.get("carpeta"))
    if ruta and os.path.isdir(ruta):
        videos = sorted(f for f in os.listdir(ruta) if f.lower().endswith(EXT_VIDEO) and not f.startswith("."))
        if not videos:
            raise HTTPException(400, "No hay videos en esa carpeta: %s" % ruta)
        carpeta = carpeta or _nombre_carpeta(os.path.basename(os.path.normpath(ruta)))
        ya = {os.path.normcase(os.path.abspath(p["fuente"])) for p in _todos_proyectos()}
        hechos, errores = [], []
        for f in videos:
            fp = os.path.join(ruta, f)
            if os.path.normcase(os.path.abspath(fp)) in ya:
                continue
            try:
                hechos.append(_importar(fp, carpeta))
            except Exception as e:
                errores.append("%s: %s" % (f, e))
        return {"varios": hechos, "errores": errores, "carpeta": carpeta}
    if not ruta or not os.path.isfile(ruta):
        raise HTTPException(400, "No encuentro ese archivo: %s" % ruta)
    try:
        return _importar(ruta, carpeta)
    except Exception as e:
        raise HTTPException(400, "No pude leer el video: %s" % e)


@app.post("/api/proyectos/subir")
async def crear_desde_subida(archivo: UploadFile = File(...), carpeta: str = Form("")):
    nombre = os.path.basename(archivo.filename or "video.mp4")
    pid_tmp = uuid.uuid4().hex[:8]
    dst = os.path.join(ENTRADA, "%s_%s" % (pid_tmp, nombre))
    with open(dst, "wb") as fh:
        while True:
            b = await archivo.read(8 << 20)
            if not b:
                break
            fh.write(b)
    try:
        p = _nuevo_proyecto(dst, nombre, True)
    except Exception as e:
        os.remove(dst)
        raise HTTPException(400, "No pude leer el video: %s" % e)
    c = _nombre_carpeta(carpeta)
    if c:
        p["carpeta"] = c
        _guardar(p)
        _guardar_carpetas(_carpetas_guardadas() + [c])
    return p


@app.get("/api/proyectos/{pid}")
def ver(pid: str):
    p = _analisis_huerfano(_leer(pid))
    p["correccion"] = _corr(p)
    p["firma_correccion"] = correccion.firma(p, p["correccion"])
    if p["estado"] == "listo":
        ana, _, _ = _analisis(pid)
        p["analisis"] = {"cuadros": ana["cuadros"], "paso": ana["paso"], "cortes": ana["cortes"],
                         "repetidos": len(ana["repetidos"]), "pistas": list(ana["pistas"].values()),
                         "geo": ana.get("geo") or {"ancho": p["info"]["ancho"], "alto": p["info"]["alto"], "corregido": False},
                         "firma": (ana.get("instantanea") or {}).get("firma")}
        fa = p["analisis"]["firma"]
        p["correccion_cambiada"] = (fa != p["firma_correccion"]) if fa else correccion.activa(p, p["correccion"])
    p["edicion"].setdefault("color", dict(color.DEF_COLOR))
    if p.get("render_pendiente"):
        av = render.avance(_partes_render(pid))
        if av and not _render_activo(pid):
            p["render_pendiente"]["avance"] = av
            p["render_pendiente"]["edicion_cambiada"] = _huella(p["edicion"]) != p["render_pendiente"].get("ed")
        else:
            p.pop("render_pendiente")
    return p


def _huella(x):
    import hashlib
    return hashlib.sha1(json.dumps(x, sort_keys=True, default=str).encode()).hexdigest()[:12]


def _partes_render(pid):
    return os.path.join(_pdir(pid), "render_partes")


def _render_activo(pid):
    return any(j["proyecto"] == pid and j["tipo"] == "render" and j["estado"] in ("en cola", "corriendo")
               for j in TRABAJOS.values())


@app.delete("/api/proyectos/{pid}/render_pendiente")
def descartar_render(pid: str):
    """Borra lo hecho de un render cortado (las partes) y el aviso de "Retomar"."""
    if _render_activo(pid):
        raise HTTPException(409, "Hay un render de este proyecto en curso")
    if render.en_uso(_partes_render(pid)):
        raise HTTPException(409, "Ese render se está haciendo en otra ventana de Retimorph: detenelo primero")
    shutil.rmtree(_partes_render(pid), ignore_errors=True)
    p = _leer(pid)
    p.pop("render_pendiente", None)
    _guardar(p)
    _renders_cache["t"] = 0.0
    return {"ok": True}


@app.delete("/api/proyectos/{pid}")
def borrar(pid: str):
    p = _leer(pid)
    if p.get("copiado") and os.path.dirname(p["fuente"]) == ENTRADA:
        try:
            os.remove(p["fuente"])
        except Exception:
            pass
    shutil.rmtree(_pdir(pid), ignore_errors=True)
    _datos.pop(pid, None)
    return {"ok": True}


@app.get("/api/proyectos/{pid}/muestras")
def muestras(pid: str):
    _, mu, _ = _analisis(pid)
    return Response(json.dumps(mu, separators=(",", ":")), media_type="application/json")


@app.get("/api/proyectos/{pid}/miniatura/{gid}")
def miniatura(pid: str, gid: int):
    f = os.path.join(_pdir(pid), "miniaturas", "%d.jpg" % gid)
    if not os.path.exists(f):
        raise HTTPException(404)
    return FileResponse(f, media_type="image/jpeg", headers={"Cache-Control": "max-age=86400"})


def _rango(path, req, media):
    size = os.path.getsize(path)
    rng = req.headers.get("range")
    if not rng:
        return FileResponse(path, media_type=media, headers={"Accept-Ranges": "bytes"})
    m = re.match(r"bytes=(\d*)-(\d*)", rng)
    a = int(m.group(1)) if m and m.group(1) else 0
    b = int(m.group(2)) if m and m.group(2) else size - 1
    b = min(b, size - 1)
    if a > b:
        return Response(status_code=416, headers={"Content-Range": "bytes */%d" % size})

    def it():
        with open(path, "rb") as fh:
            fh.seek(a)
            left = b - a + 1
            while left > 0:
                chunk = fh.read(min(1 << 20, left))
                if not chunk:
                    break
                left -= len(chunk)
                yield chunk
    return StreamingResponse(it(), status_code=206, media_type=media, headers={
        "Content-Range": "bytes %d-%d/%d" % (a, b, size), "Accept-Ranges": "bytes", "Content-Length": str(b - a + 1)})


@app.get("/api/proyectos/{pid}/proxy.mp4")
def proxy(pid: str, req: Request):
    f = os.path.join(_pdir(pid), "proxy.mp4")
    if not os.path.exists(f):
        raise HTTPException(404, "Todavía no hay vista previa")
    return _rango(f, req, "video/mp4")


@app.put("/api/proyectos/{pid}/edicion")
async def editar(pid: str, req: Request):
    ed = await req.json()
    p = _leer(pid)
    ed.setdefault("aspecto", "9:16")
    for k in ("cambios", "anclas", "recortes"):
        ed.setdefault(k, [])
    if ed.get("montaje"):
        ed["recortes"] = []
    ed.setdefault("tomas", {})
    ed.setdefault("color", dict(color.DEF_COLOR))
    ed.setdefault("velocidad", {"puntos": [], "curva": "suave"})
    p["edicion"] = ed
    _guardar(p)
    ana, mu, cache = _analisis(pid)
    inf_c = _inf_c(p, ana)
    tray = encuadre.calcular(inf_c, ana, mu, ed, cache, _geo_analisis(pid, p, ana))
    return encuadre.para_cliente(inf_c, tray)


@app.get("/api/proyectos/{pid}/trayectoria")
def trayectoria(pid: str):
    p = _leer(pid)
    ana, mu, cache = _analisis(pid)
    inf_c = _inf_c(p, ana)
    tray = encuadre.calcular(inf_c, ana, mu, p["edicion"], cache, _geo_analisis(pid, p, ana))
    return encuadre.para_cliente(inf_c, tray)


# ------------------------------------------------------------------ corrección: lente, giroscopio, estirado
def _estado_correccion(pid, p):
    corr = _corr(p)
    inf = p["info"]
    le = correccion.lente_para(p, corr, inf)
    out = {"correccion": corr, "giro": p.get("giro"), "giro_sinc": p.get("giro_sinc"), "ajustes_camara": p.get("ajustes_camara") or {},
           "lente_video": bool(p.get("lente_video")), "lente": le.resumen() if le is not None else None,
           "firma": correccion.firma(p, corr), "info": inf}
    try:
        g = geometria.Geometria(inf, corr, le)
        out["geo"] = g.resumen()
    except Exception as e:
        out["geo"] = {"error": str(e)}
    if corr["lente"].get("fuente") == "base" and corr["lente"].get("base_id") is not None:
        try:
            out["base"] = lente.buscar_id(int(corr["lente"]["base_id"]))
        except Exception:
            pass
    listo = p.get("estado") == "listo"
    fa = None
    if listo:
        try:
            ana, _, _ = _analisis(pid)
            fa = (ana.get("instantanea") or {}).get("firma")
        except Exception:
            pass
    out["analizado"] = listo
    out["cambiada"] = bool(listo and ((fa != out["firma"]) if fa else correccion.activa(p, corr)))
    return out


@app.get("/api/proyectos/{pid}/correccion")
def ver_correccion(pid: str):
    p = _leer(pid)
    if p.get("deteccion", 0) < DETECCION and not (p.get("giro") or {}).get("interno") is False:
        # proyecto de una versión anterior: volver a buscar giroscopio/cuaterniones y perfil de lente una vez
        p["correccion"] = _corr(p)
        if not p.get("giro"):
            p["giro"] = None
            p["giro_sinc"] = None
        try:
            correccion.detectar(p, p["fuente"], _pdir(pid))
        except Exception:
            traceback.print_exc()
        p["deteccion"] = DETECCION
        _guardar(p)
    return _estado_correccion(pid, p)


@app.put("/api/proyectos/{pid}/correccion")
async def editar_correccion(pid: str, req: Request):
    body = await req.json()
    p = _leer(pid)
    p["correccion"] = geometria.completar(body)
    _guardar(p)
    return _estado_correccion(pid, p)


@app.post("/api/proyectos/{pid}/giro")
async def subir_giro(pid: str, archivo: UploadFile = File(...)):
    p = _leer(pid)
    d = _pdir(pid)
    nombre = os.path.basename(archivo.filename or "giro.bin")
    dst = os.path.join(d, "giro_" + re.sub(r"[^\w.\-]+", "_", nombre))
    with open(dst, "wb") as fh:
        while True:
            b = await archivo.read(8 << 20)
            if not b:
                break
            fh.write(b)
    try:
        correccion.cargar_archivo_giro(p, dst, d)
    except Exception as e:
        raise HTTPException(400, "No pude leer el giroscopio de ese archivo: %s" % e)
    _guardar(p)
    return _estado_correccion(pid, p)


@app.delete("/api/proyectos/{pid}/giro")
def quitar_giro(pid: str):
    p = _leer(pid)
    d = _pdir(pid)
    for f in ("giro.npz", "giro.json"):
        try:
            os.remove(os.path.join(d, f))
        except Exception:
            pass
    p["giro"] = None
    p["giro_sinc"] = None
    correccion.detectar(p, p["fuente"], d)  # vuelve al giroscopio del video, si tiene
    _guardar(p)
    return _estado_correccion(pid, p)


@app.post("/api/proyectos/{pid}/sincronizar")
def sincronizar(pid: str):
    p = _leer(pid)
    if not p.get("giro"):
        raise HTTPException(409, "Este video no tiene giroscopio: subí el archivo primero")
    return _publico(_nuevo_trabajo("sincronizar", pid))


@app.get("/api/proyectos/{pid}/estab")
def ver_estab(pid: str):
    p = _leer(pid)
    corr = _corr(p)
    if not correccion.estab_posible(p, corr) or not p.get("giro_sinc"):
        return {"listo": False}
    g = _geo_actual(pid, p)
    r = getattr(g, "resumen_estab", None)
    return {"listo": bool(r), "datos": r, "fps": p["info"]["fps"]}


def _jpeg(img, calidad=88):
    import cv2
    ok, b = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, calidad])
    return Response(b.tobytes(), media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/proyectos/{pid}/vista.jpg")
def vista(pid: str, t: float = 0.0, antes: int = 0, ancho: int = 960):
    p = _leer(pid)
    inf = p["info"]
    k = int(max(0, round(t * inf["fps"])))
    ancho = int(max(160, min(ancho, 1920)))
    if antes:
        aw = ancho
        ah = int(round(aw * inf["alto"] / inf["ancho"] / 2)) * 2
        try:
            b = next(ffm.leer(p["fuente"], aw, ah, "bgr24", inicio=k / inf["fps"] if k else None, cuadros=1))
        except StopIteration:
            raise HTTPException(404, "No hay cuadro en ese tiempo")
        return _jpeg(np.frombuffer(b, np.uint8).reshape(ah, aw, 3))
    try:
        g = _geo_actual(pid, p)
    except Exception as e:
        raise HTTPException(400, "No pude armar la corrección: %s" % e)
    if g is None or not g.activo:
        return vista(pid, t, 1, ancho)
    aw = ancho
    ah = int(round(aw * g.Hc / g.Wc / 2)) * 2
    try:
        _, img = next(g.cuadros(p["fuente"], inf, aw, ah, inicio_cuadro=k, cantidad=1, dev=modelos.dispositivo()))
    except StopIteration:
        raise HTTPException(404, "No hay cuadro en ese tiempo")
    return _jpeg(img)


@app.get("/api/proyectos/{pid}/sugerencias")
def sugerencias_montaje(pid: str):
    """Momentos de acción (para cámara lenta) y tiempo quieto al principio y al final (para recortar), medidos con el
    giroscopio sincronizado o, si no hay, con el movimiento de la imagen. La primera vez sin giroscopio tarda unos
    segundos; después queda guardado."""
    p = _leer(pid)
    fa = os.path.join(_pdir(pid), "analisis.json")
    if p.get("estado") != "listo" or not os.path.exists(fa):
        raise HTTPException(400, "Primero hay que analizar el clip")
    with open(fa, encoding="utf-8") as fh:
        ana = json.load(fh)
    try:
        return actividad.calcular(_pdir(pid), p, ana)
    except Exception as e:
        raise HTTPException(400, "No pude medir el movimiento del clip: %s" % e)


@app.post("/api/proyectos/{pid}/ca_auto")
async def ca_auto(pid: str, req: Request):
    body = await req.json()
    p = _leer(pid)
    le = correccion.lente_para(p, _corr(p), p["info"])
    try:
        return correccion.ca_auto(p["fuente"], p["info"], le, float(body.get("t", 0.0)))
    except Exception as e:
        raise HTTPException(400, "No pude medir la aberración: %s" % e)


@app.get("/api/lentes")
def buscar_lentes(q: str = "", ancho: int = 0, alto: int = 0):
    return lente.buscar(q, ancho or None, alto or None, 60)


# ------------------------------------------------------------------ color
@app.get("/api/luts")
def luts():
    return color.listar_luts(LUTS)


@app.post("/api/luts")
async def subir_lut(archivo: UploadFile = File(...)):
    nombre = re.sub(r"[^\w.\- ]+", "_", os.path.basename(archivo.filename or "lut.cube"))
    if not nombre.lower().endswith(".cube"):
        raise HTTPException(400, "Solo LUTs .cube")
    dst = os.path.join(LUTS, nombre)
    data = await archivo.read()
    tmp = dst + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(data)
    try:
        color.leer_cube(tmp)
    except Exception as e:
        os.remove(tmp)
        raise HTTPException(400, str(e))
    os.replace(tmp, dst)
    return {"nombre": nombre, "luts": color.listar_luts(LUTS)}


@app.post("/api/proyectos/{pid}/lut")
async def lut_vista(pid: str, req: Request):
    body = await req.json()
    col = body.get("color") or dict(color.DEF_COLOR)
    si = body.get("toma")
    par = color.params_toma(col, si if si is not None else -1)
    if body.get("parametros"):
        par = dict(color.NEUTRO, **body["parametros"])
    try:
        lut = color.hornear(col, par, LUTS, N_LUT)
    except Exception as e:
        raise HTTPException(400, str(e))
    return Response(color.a_half(lut), media_type="application/octet-stream", headers={"X-Lut-N": str(N_LUT)})


@app.post("/api/proyectos/{pid}/balance")
async def balance(pid: str, req: Request):
    body = await req.json()
    p = _leer(pid)
    inf = p["info"]
    aw = 640
    ah = int(round(aw * inf["alto"] / inf["ancho"] / 2)) * 2
    t = float(body.get("t", 0.0))
    try:
        b = next(ffm.leer(p["fuente"], aw, ah, "rgb24", inicio=t if t > 0 else None, cuadros=1))
    except StopIteration:
        raise HTTPException(404, "No hay cuadro en ese tiempo")
    rgb = np.frombuffer(b, np.uint8).reshape(-1, 3) / 255.0
    return color.balance_auto(rgb, body.get("color") or p["edicion"].get("color"), LUTS)


# ------------------------------------------------------------------ trabajos (uno a la vez: comparten la GPU)
TRABAJOS = {}
_cola = []
_cola_cv = threading.Condition()


def _nuevo_trabajo(tipo, pid, datos=None):
    j = {"id": uuid.uuid4().hex[:10], "tipo": tipo, "proyecto": pid, "estado": "en cola", "progreso": 0.0,
         "texto": "Esperando turno…", "creado": time.time(), "datos": datos or {}, "resultado": None, "error": None}
    j["_cancel"] = threading.Event()
    j["_cancel"].pausa = threading.Event()  # pausa a mano (la atiende el regulador entre cuadro y cuadro)
    j["pausado"] = False
    TRABAJOS[j["id"]] = j
    with _cola_cv:
        _cola.append(j["id"])
        _cola_cv.notify()
    return j


def _publico(j):
    return {k: v for k, v in j.items() if not k.startswith("_")}


def _ejecutar(j):
    pid = j["proyecto"]

    def prog(f, txt):
        j["progreso"] = round(float(f), 4)
        j["texto"] = txt

    if j["tipo"] == "secuencia":
        j["resultado"] = _render_secuencia(pid[4:], j["datos"], prog, j["_cancel"])
        return
    p = _leer(pid)
    if j["tipo"] == "sincronizar":
        sc = correccion.sincronizar(p, _pdir(pid), prog, j["_cancel"])
        p2 = _leer(pid)
        p2["giro_sinc"] = sc
        _guardar(p2)
        j["resultado"] = sc
    elif j["tipo"] == "analizar":
        estado_previo = p["estado"]
        p["estado"] = "analizando"
        _guardar(p)
        try:
            corr = _corr(p)
            if correccion.estab_posible(p, corr) and not p.get("giro_sinc"):
                sub = lambda f, txt: prog(0.3 * f, txt)
                p["giro_sinc"] = correccion.sincronizar(p, _pdir(pid), sub, j["_cancel"])
                _guardar(p)
                base_prog = 0.3
            else:
                base_prog = 0.0
            prog(base_prog, "Preparando la corrección…")
            previo = _analisis_previo(pid, p)
            inst = correccion.instantanea(p, corr, p["info"], correccion.n_estimado(p))
            geo = correccion.construir(inst, p["info"], _pdir(pid))
            sub2 = (lambda f, txt: prog(base_prog + (1 - base_prog) * f, txt)) if base_prog else prog
            res = analisis.analizar(p["fuente"], p["info"], _pdir(pid), modelos.Modelos(), modelos.dispositivo(), sub2,
                                    j["_cancel"], geo, {"instantanea": inst if geo is not None else None})
            p = _leer(pid)
            p["info"]["cuadros"] = res["cuadros"]
            p["estado"] = "listo"
            _remapear_sujetos(pid, p, previo)
            _guardar(p)
            _datos.pop(pid, None)
            j["resultado"] = {"cortes": len(res["cortes"]) - 1, "repetidos": len(res["repetidos"]), "sujetos": len(res["pistas"]),
                              "corregido": geo is not None}
        except BaseException:
            p = _leer(pid)
            p["estado"] = "listo" if (estado_previo == "listo" and os.path.exists(os.path.join(_pdir(pid), "analisis.json"))) else "nuevo"
            _guardar(p)
            raise
    elif j["tipo"] == "render":
        ana, mu, cache = _analisis(pid)
        op = j["datos"]
        base = re.sub(r"[^\w\-]+", "_", os.path.splitext(p["nombre"])[0])[:60]
        fmt = op.get("formato", "h264")
        ext = render.FORMATOS.get(fmt, render.FORMATOS["h264"])["ext"]
        nom = "%s_%s_%s_%s%s" % (base, op.get("aspecto", "9:16").replace(":", "x"), op.get("res", "1080"),
                                 time.strftime("%Y%m%d-%H%M%S"), ext)
        salida = os.path.join(SALIDAS, nom)
        prog(0.0, "Preparando modelos y corrección…")
        # queda anotado en el proyecto: si se corta (apagón, cancelar), el editor ofrece "Retomar"
        p2 = _leer(pid)
        p2["render_pendiente"] = {"op": op, "desde": time.time(), "ed": _huella(p["edicion"])}
        _guardar(p2)
        geo = _geo_analisis(pid, p, ana)
        r = render.renderizar(p["fuente"], p["info"], ana, mu, p["edicion"], op, salida, prog, j["_cancel"], cache, geo,
                              LUTS, partes=_partes_render(pid), firma_extra=_firma_motor())
        p2 = _leer(pid)
        p2.pop("render_pendiente", None)
        _guardar(p2)
        j["resultado"] = r


def _trabajador():
    while True:
        with _cola_cv:
            while not _cola:
                _cola_cv.wait()
            jid = _cola.pop(0)
        j = TRABAJOS.get(jid)
        if not j or j["estado"] == "cancelado":
            continue
        j["estado"] = "corriendo"
        j["inicio"] = time.time()
        ffm.despierta(True)  # que Windows no suspenda la PC a mitad de un render largo
        try:
            _ejecutar(j)
            j["estado"] = "listo"
            j["progreso"] = 1.0
            j["texto"] = "Listo"
        except (analisis.Cancelado, render.Cancelado, giro.Cancelado):
            j["estado"] = "cancelado"
            j["texto"] = "Cancelado"
        except Exception as e:
            traceback.print_exc()
            j["estado"] = "error"
            j["error"] = str(e)
            j["texto"] = "Error: %s" % e
        finally:
            j["fin"] = time.time()
            ffm.despierta(False)
            gpu.vaciar()


threading.Thread(target=_trabajador, daemon=True).start()


@app.post("/api/proyectos/{pid}/analizar")
def analizar(pid: str):
    _leer(pid)
    for j in TRABAJOS.values():
        if j["proyecto"] == pid and j["tipo"] in ("analizar", "sincronizar") and j["estado"] in ("en cola", "corriendo"):
            if j["tipo"] == "analizar":
                return _publico(j)
    return _publico(_nuevo_trabajo("analizar", pid))


@app.post("/api/proyectos/{pid}/render")
async def renderizar(pid: str, req: Request):
    op = await req.json()
    p = _leer(pid)
    if p["estado"] != "listo":
        raise HTTPException(409, "Primero analizá el video")
    _renders_cache["t"] = 0.0
    return _publico(_nuevo_trabajo("render", pid, op))


# ------------------------------------------------------------------ secuencias (varios clips -> un video final)
TRANS_SEC = ("corte", "fundido", "negro", "blanco", "barrido")


def _sfile(sid):
    if not re.fullmatch(r"[a-z0-9]{8,32}", sid or ""):
        raise HTTPException(404, "Secuencia inválida")
    return os.path.join(SECS, sid + ".json")


def _sdir(sid):
    _sfile(sid)
    return os.path.join(SECS, sid)


def _leer_sec(sid):
    f = _sfile(sid)
    if not os.path.exists(f):
        raise HTTPException(404, "No existe la secuencia")
    with open(f, encoding="utf-8") as fh:
        return json.load(fh)


def _guardar_sec(s):
    f = _sfile(s["id"])
    with _guardar_lock:
        with open(f + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(s, fh, ensure_ascii=False, indent=1)
        os.replace(f + ".tmp", f)


def _trans_ok(t):
    if not isinstance(t, dict) or t.get("tipo") not in TRANS_SEC:
        return None
    return {"tipo": t["tipo"], "dur": round(min(3.0, max(0.1, float(t.get("dur") or 0.5))), 3)}


def _limpiar_sec(datos, previa=None):
    s = dict(previa or {})
    if "nombre" in datos:
        s["nombre"] = (str(datos.get("nombre") or "").strip() or "Secuencia")[:80]
    if "clips" in datos:
        clips = []
        for c in datos.get("clips") or []:
            pid = c.get("pid") if isinstance(c, dict) else c
            if not isinstance(pid, str) or not re.fullmatch(r"[a-z0-9]{8,32}", pid):
                continue
            x = {"pid": pid}
            t = _trans_ok(c.get("trans")) if isinstance(c, dict) else None
            if t:
                x["trans"] = t
            clips.append(x)
        s["clips"] = clips[:60]
    if "trans" in datos:
        s["trans"] = _trans_ok(datos.get("trans")) or {"tipo": "corte", "dur": 0.5}
    if isinstance(datos.get("op"), dict):
        s["op"] = datos["op"]
    if "carpeta" in datos:
        s["carpeta"] = _nombre_carpeta(datos.get("carpeta"))
    s.setdefault("nombre", "Secuencia")
    s.setdefault("clips", [])
    s.setdefault("trans", {"tipo": "fundido", "dur": 0.5})
    s.setdefault("op", {})
    return s


def _duracion_final(p, lenta=1):
    """Segundos que dura el video renderizado de un proyecto (montaje, reversa, curva de velocidad, cámara lenta)."""
    inf = p["info"]
    fps = ffm.fps_frac(inf)
    n = int(inf.get("cuadros") or round(inf["duracion"] * float(fps)))
    ed = p.get("edicion") or {}
    try:
        info = tiempo.montaje_info(ed, n, fps)
        segs = [(x["a"], x["b"]) for x in info]
        pos = tiempo.posiciones(n, fps, fps, max(1, int(lenta or 1)), ed.get("velocidad"), segs, ed.get("transiciones"),
                                info=info)
        return len(pos) / float(fps), info
    except Exception:
        return float(inf["duracion"]), [{"a": 0, "b": n, "rev": False}]


def _uniones(s):
    """Transición de cada unión: la propia del clip que entra o la general de la secuencia."""
    g = s.get("trans") or {"tipo": "corte", "dur": 0.5}
    return [c.get("trans") or g for c in s["clips"][1:]]


def _sec_publica(s):
    lenta = int((s.get("op") or {}).get("lenta") or 1)
    clips = []
    for c in s["clips"]:
        x = dict(c)
        try:
            p = _leer(c["pid"])
        except HTTPException:
            x.update(falta=True, nombre="(proyecto borrado)", duracion=0.0, estado="falta")
            clips.append(x)
            continue
        dur, info = _duracion_final(p, lenta)
        fps = p["info"]["fps"]
        a = info[0] if info else {"a": 0, "b": 1}
        t0 = ((a["b"] - 1) if a.get("rev") else a["a"]) / fps
        x.update(nombre=p["nombre"], estado=p["estado"], duracion=round(dur, 3), t0=round(t0 + 0.05, 3),
                 aspecto=(p.get("edicion") or {}).get("aspecto", "9:16"), fps=fps)
        clips.append(x)
    ok = [c for c in clips if not c.get("falta")]
    durs = [max(0.05, c["duracion"]) for c in ok]
    un = _uniones({"clips": ok, "trans": s.get("trans")})
    tr = secuencia.duraciones_union(durs, un) if len(ok) > 1 else []
    out = dict(s, clips=clips)
    out["uniones"] = [{"tipo": t, "dur": round(d, 3)} for t, d in tr]
    out["duracion"] = round(sum(durs) - sum(d for _, d in tr), 3)
    out["trabajo"] = next((_publico(j) for j in sorted(TRABAJOS.values(), key=lambda j: -j["creado"])
                           if j["proyecto"] == "sec:" + s["id"]), None)
    return out


def _todas_secuencias():
    out = []
    for f in os.listdir(SECS):
        if f.endswith(".json"):
            try:
                with open(os.path.join(SECS, f), encoding="utf-8") as fh:
                    out.append(json.load(fh))
            except Exception:
                pass
    return out


@app.get("/api/secuencias")
def listar_secuencias():
    out = []
    for s in _todas_secuencias():
        try:
            out.append({"id": s["id"], "nombre": s.get("nombre", "Secuencia"), "creado": s.get("creado", 0),
                        "clips": len(s.get("clips") or []), "carpeta": s.get("carpeta") or "",
                        "pids": [c.get("pid") for c in (s.get("clips") or [])][:60]})
        except Exception:
            pass
    return sorted(out, key=lambda x: -x["creado"])


@app.post("/api/secuencias")
def crear_secuencia(datos: dict = Body(default={})):
    s = _limpiar_sec(datos)
    s["id"] = uuid.uuid4().hex[:12]
    s["creado"] = time.time()
    if not datos.get("nombre"):
        s["nombre"] = ("Sequence " if _idioma() == "en" else "Secuencia ") + time.strftime("%d-%m %H:%M")
    _guardar_sec(s)
    return _sec_publica(s)


@app.get("/api/secuencias/{sid}")
def ver_secuencia(sid: str):
    return _sec_publica(_leer_sec(sid))


@app.put("/api/secuencias/{sid}")
def editar_secuencia(sid: str, datos: dict = Body(...)):
    previa = _leer_sec(sid)
    s = _limpiar_sec(datos, previa)
    _guardar_sec(s)
    # clips que ya no están: sus renders guardados sobran
    quedan = {c["pid"] for c in s["clips"]}
    cdir = os.path.join(_sdir(sid), "clips")
    if os.path.isdir(cdir):
        for f in os.listdir(cdir):
            if f.split("_", 1)[0] not in quedan:
                try:
                    os.remove(os.path.join(cdir, f))
                except OSError:
                    pass
    return _sec_publica(s)


@app.delete("/api/secuencias/{sid}")
def borrar_secuencia(sid: str):
    _leer_sec(sid)
    if any(j["proyecto"] == "sec:" + sid and j["estado"] in ("en cola", "corriendo") for j in TRABAJOS.values()):
        raise HTTPException(409, "La secuencia se está renderizando: cancelá el trabajo primero")
    os.remove(_sfile(sid))
    shutil.rmtree(_sdir(sid), ignore_errors=True)
    return {"ok": True}


@app.post("/api/secuencias/{sid}/render")
def renderizar_secuencia(sid: str, op: dict = Body(...)):
    s = _leer_sec(sid)
    s["op"] = op
    _guardar_sec(s)
    if len(s["clips"]) < 1:
        raise HTTPException(409, "La secuencia no tiene clips")
    faltan, sin = [], []
    for c in s["clips"]:
        try:
            p = _leer(c["pid"])
            if p["estado"] != "listo":
                sin.append(p["nombre"])
        except HTTPException:
            faltan.append(c["pid"])
    if faltan:
        raise HTTPException(409, "Hay clips de proyectos que se borraron: sacalos de la secuencia")
    if sin:
        raise HTTPException(409, "Primero analizá: " + ", ".join(sin))
    for j in TRABAJOS.values():
        if j["proyecto"] == "sec:" + sid and j["estado"] in ("en cola", "corriendo"):
            return _publico(j)
    return _publico(_nuevo_trabajo("secuencia", "sec:" + sid, op))


def _render_secuencia(sid, op, prog, cancel):
    """Renderiza cada clip con las opciones de la secuencia (lo que no cambió se reusa) y después los une."""
    s = _leer_sec(sid)
    if not s["clips"]:
        raise RuntimeError("La secuencia no tiene clips")
    proys = []
    for c in s["clips"]:
        try:
            proys.append(_leer(c["pid"]))
        except HTTPException:
            raise RuntimeError("Falta un clip: se borró su proyecto")
    un = _uniones(s)
    fmt = op.get("formato", "h264")
    ext = render.FORMATOS.get(fmt, render.FORMATOS["h264"])["ext"]
    op_clip = dict(op)
    if secuencia.necesita_recodificar(un):
        op_clip["calidad"] = "maxima"  # se vuelven a codificar al unir: los intermedios van con calidad máxima
    lenta = int(op.get("lenta") or 1)
    pesos = [max(0.5, _duracion_final(p, lenta)[0]) for p in proys]
    tot = sum(pesos) * 1.06
    cdir = os.path.join(_sdir(sid), "clips")
    os.makedirs(cdir, exist_ok=True)
    hechos, acum = [], 0.0
    for i, (p, w) in enumerate(zip(proys, pesos)):
        pid = p["id"]
        fa = os.path.join(_pdir(pid), "analisis.json")
        h = _huella({"ed": p["edicion"], "op": op_clip, "v": _firma_motor(), "f": p["fuente"], "corr": p.get("correccion"),
                     "giro": p.get("giro_sinc"), "ana": os.path.getmtime(fa) if os.path.exists(fa) else 0})
        archivo = os.path.join(cdir, "%s_%s%s" % (pid, h, ext))
        nombre = os.path.splitext(p["nombre"])[0][:40]
        if not os.path.exists(archivo):
            for f in os.listdir(cdir):  # versión vieja de este clip
                if f.startswith(pid + "_"):
                    try:
                        os.remove(os.path.join(cdir, f))
                    except OSError:
                        pass
            base = acum

            def sub(f, txt, base=base, w=w, i=i, nombre=nombre):
                prog((base + f * w) / tot, "Clip %d de %d (%s) · %s" % (i + 1, len(proys), nombre, txt))

            ana, mu, cache = _analisis(pid)
            geo = _geo_analisis(pid, p, ana)
            render.renderizar(p["fuente"], p["info"], ana, mu, p["edicion"], op_clip, archivo, sub, cancel, cache, geo,
                              LUTS, partes=os.path.join(_sdir(sid), "partes", pid), firma_extra=_firma_motor() + h)
        hechos.append(secuencia.sondear(archivo))
        acum += w
        prog(acum / tot, "Clip %d de %d listo" % (i + 1, len(proys)))
        if cancel.is_set():
            raise render.Cancelado()
    base = re.sub(r"[^\w\-]+", "_", s.get("nombre") or "secuencia")[:60]
    nom = "%s_%s_%s_%s%s" % (base, op.get("aspecto", "9:16").replace(":", "x"), op.get("res", "1080"),
                             time.strftime("%Y%m%d-%H%M%S"), ext)
    salida = os.path.join(SALIDAS, nom)
    r = secuencia.unir(hechos, un, op, salida, lambda f, txt: prog((acum + f * (tot - acum)) / tot, txt), cancel)
    r["clips"] = len(hechos)
    return r


@app.get("/api/trabajos")
def trabajos():
    return [_publico(j) for j in sorted(TRABAJOS.values(), key=lambda j: -j["creado"])][:30]


@app.get("/api/trabajos/{jid}")
def trabajo(jid: str):
    j = TRABAJOS.get(jid)
    if not j:
        raise HTTPException(404)
    return _publico(j)


@app.post("/api/trabajos/{jid}/pausa")
def pausar(jid: str, datos: dict):
    """Pausa o sigue un trabajo (render o análisis). En pausa la GPU descansa; no se pierde nada."""
    j = TRABAJOS.get(jid)
    if not j:
        raise HTTPException(404)
    if datos.get("pausado"):
        j["_cancel"].pausa.set()
        j["pausado"] = True
        if j["estado"] == "corriendo":
            j["texto"] = "En pausa: tocá Seguir para continuar"
    else:
        j["_cancel"].pausa.clear()
        j["pausado"] = False
    return _publico(j)


@app.post("/api/trabajos/{jid}/cancelar")
def cancelar(jid: str):
    j = TRABAJOS.get(jid)
    if not j:
        raise HTTPException(404)
    j["_cancel"].set()
    j["_cancel"].pausa.clear()
    if j["estado"] == "en cola":
        j["estado"] = "cancelado"
        j["texto"] = "Cancelado"
    return _publico(j)


# ------------------------------------------------------------------ salidas
@app.get("/api/salidas")
def salidas():
    out = []
    for f in os.listdir(SALIDAS):
        fp = os.path.join(SALIDAS, f)
        if f.lower().endswith(EXT_SALIDA) and ".tmp." not in f:
            out.append({"nombre": f, "mb": round(os.path.getsize(fp) / 2 ** 20, 1), "fecha": os.path.getmtime(fp)})
    return sorted(out, key=lambda x: -x["fecha"])


@app.get("/salidas/{nombre}")
def bajar(nombre: str, req: Request, descargar: int = 0):
    fp = os.path.join(SALIDAS, os.path.basename(nombre))
    if not os.path.exists(fp):
        raise HTTPException(404)
    r = _rango(fp, req, "video/quicktime" if fp.lower().endswith(".mov") else "video/mp4")
    if descargar:  # en el celular: se guarda como archivo en vez de abrirse en el reproductor
        r.headers["Content-Disposition"] = 'attachment; filename="%s"' % os.path.basename(fp).replace('"', "")
    return r


@app.get("/api/salidas/{nombre}/miniatura.jpg")
def miniatura_salida(nombre: str):
    """Un cuadro del video exportado (para la lista de videos del celular), guardado para no decodificar cada vez."""
    fp = os.path.join(SALIDAS, os.path.basename(nombre))
    if not os.path.exists(fp):
        raise HTTPException(404)
    d = os.path.join(RAIZ, "cache", "miniaturas_salidas")
    os.makedirs(d, exist_ok=True)
    f = os.path.join(d, "%s_%d.jpg" % (re.sub(r"[^\w\-.]+", "_", os.path.basename(fp)), int(os.path.getmtime(fp))))
    if not os.path.exists(f):
        try:
            inf = ffm.info(fp)
            aw = 240
            ah = int(round(aw * inf["alto"] / inf["ancho"] / 2)) * 2
            b = next(ffm.leer(fp, aw, ah, "bgr24", inicio=inf["duracion"] * 0.4 or None, cuadros=1))
        except Exception:
            raise HTTPException(404, "No pude leer el video")
        import cv2
        ok, buf = cv2.imencode(".jpg", np.frombuffer(b, np.uint8).reshape(ah, aw, 3), [cv2.IMWRITE_JPEG_QUALITY, 80])
        with open(f + ".tmp", "wb") as fh:
            fh.write(buf.tobytes())
        os.replace(f + ".tmp", f)
    return FileResponse(f, media_type="image/jpeg", headers={"Cache-Control": "max-age=86400"})


@app.get("/api/red")
def red_estado(request: Request):
    cfg = _red_cfg()
    local = _es_local(request.client.host if request.client else "")
    urls = ["http://%s:%d/" % (ip, PUERTO[0]) for ip in _RED["ips"]]
    d = {"activo": _RED["server"] is not None, "pedido": cfg["activo"], "urls": urls, "error": _RED["error"],
         "remoto": not local, "ips": ips_locales() if local else []}
    if local and urls:
        d["url_qr"] = urls[0] + "?clave=" + cfg["clave"]
    return d


@app.post("/api/red")
def red_cambiar(datos: dict, request: Request):
    if not _es_local(request.client.host if request.client else ""):
        raise HTTPException(403, "El acceso desde la red se activa o se apaga solo desde la PC")
    cfg = _red_cfg()
    if datos.get("nueva_clave"):
        cfg["clave"] = secrets.token_urlsafe(12)  # los dispositivos conectados tienen que escanear de nuevo
    cfg["activo"] = bool(datos.get("activo", cfg["activo"]))
    _red_guardar()
    if cfg["activo"]:
        _red_iniciar()
    else:
        _red_parar()
    return red_estado(request)


@app.get("/api/red/qr.png")
def red_qr(request: Request):
    if not _es_local(request.client.host if request.client else ""):
        raise HTTPException(403, "Solo desde la PC")
    d = red_estado(request)
    if not d.get("url_qr"):
        raise HTTPException(404, "El acceso desde la red está apagado")
    import cv2
    q = cv2.QRCodeEncoder.create().encode(d["url_qr"])
    q = cv2.resize(q, None, fx=8, fy=8, interpolation=cv2.INTER_NEAREST)
    q = cv2.copyMakeBorder(q, 32, 32, 32, 32, cv2.BORDER_CONSTANT, value=255)
    ok, png = cv2.imencode(".png", q)
    return Response(png.tobytes(), media_type="image/png", headers={"Cache-Control": "no-store"})


@app.post("/api/salidas/{nombre}/mostrar")
def mostrar(nombre: str, request: Request):
    if not _es_local(request.client.host if request.client else ""):
        raise HTTPException(403, "La carpeta se abre en la PC: usá «Ver / descargar» desde este dispositivo")
    fp = os.path.join(SALIDAS, os.path.basename(nombre))
    if not os.path.exists(fp):
        raise HTTPException(404)
    try:
        if os.name == "nt":
            subprocess.Popen('explorer /select,"%s"' % os.path.normpath(fp))
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-R", fp])
        else:
            subprocess.Popen(["xdg-open", SALIDAS])
    except Exception as e:
        raise HTTPException(500, str(e))
    return {"ok": True}


# ------------------------------------------------------------------ actualizar desde la app
ACT = {"estado": "sin_datos", "actual": VERSION, "ultima": None, "hay": False, "notas": None, "error": None,
       "avance": 0.0, "texto": "", "t": 0.0, "tipo": actualizar.tipo_instalacion(RAIZ), "pagina": actualizar.PAGINA}
_act_lock = threading.Lock()


def _buscar_actualizacion(forzar=False):
    if not forzar and time.time() - ACT["t"] < 6 * 3600:
        return
    try:
        info = actualizar.consultar()
        ACT.update(info=info, ultima=info.get("version"), notas=info.get("notas"), t=time.time(), error=None,
                   hay=actualizar.numero(info.get("version")) > actualizar.numero(VERSION))
        if ACT["estado"] in ("sin_datos", "sin_conexion"):
            ACT["estado"] = "listo"
    except Exception as e:
        ACT.update(t=time.time() - 5.5 * 3600, error=str(e)[:200])  # sin internet: se vuelve a probar en media hora
        if ACT["estado"] == "sin_datos":
            ACT["estado"] = "sin_conexion"


def _act_publico():
    return {k: v for k, v in ACT.items() if k != "info"}


@app.get("/api/actualizacion")
def ver_actualizacion(buscar: int = 0):
    if buscar:
        _buscar_actualizacion(True)
    return _act_publico()


def _hacer_actualizacion():
    def aviso(txt):
        ACT["texto"] = txt

    def avance(f):
        ACT["avance"] = round(f, 3)

    try:
        info = ACT.get("info") or {}
        tipo = ACT["tipo"]
        if tipo == "git":
            actualizar.actualizar_git(RAIZ, aviso)
            if os.name == "nt":  # Pinokio en Windows: el servidor lo maneja Pinokio
                ACT.update(estado="reiniciar_pinokio", texto="Listo: cerrá y abrí Retimorph desde Pinokio (Stop y Start).")
                return
            ACT.update(estado="reiniciando", texto="Reiniciando…")
            time.sleep(1.5)
            os.execv(sys.executable, [sys.executable] + sys.argv)
        elif tipo == "windows":
            exe = actualizar.preparar_windows(RAIZ, info, aviso, avance)
            ACT.update(estado="reiniciando", texto="Instalando la versión %s: la app se vuelve a abrir sola." % info.get("version"))
            if not os.environ.get("REENCUADRE_LANZADOR"):
                actualizar.instalar_windows_sin_lanzador(exe, RAIZ)
            time.sleep(1.5)
            os._exit(0)  # el lanzador ve que se cerró, corre el instalador y vuelve a abrir el servidor
        elif tipo == "mac":
            actualizar.instalar_mac(RAIZ, info, aviso, avance)
            ACT.update(estado="reiniciando", texto="Abriendo la versión %s…" % info.get("version"))
            time.sleep(1.0)
            os._exit(0)
        else:
            ACT.update(estado="manual", texto="Bajá la versión nueva de la página de descargas.")
    except Exception as e:
        ACT.update(estado="error", error=str(e)[:500], texto="")


@app.post("/api/actualizar")
def hacer_actualizacion():
    with _act_lock:
        if ACT["estado"] in ("bajando", "reiniciando"):
            return _act_publico()
        if any(j["estado"] in ("en cola", "corriendo") for j in TRABAJOS.values()):
            raise HTTPException(409, "Hay trabajos en curso: esperá a que terminen (o cancelalos) para actualizar")
        if not ACT.get("info"):
            _buscar_actualizacion(True)
        if not ACT.get("hay"):
            raise HTTPException(409, "Ya tenés la última versión")
        ACT.update(estado="bajando", avance=0.0, error=None, texto="Preparando…")
        threading.Thread(target=_hacer_actualizacion, daemon=True, name="actualizar").start()
        return _act_publico()


# ------------------------------------------------------------------ renders reales (también de otra copia) y apagar
_renders_cache = {"t": 0.0, "v": None}


def _render_de_otro(partes):
    info = render.en_uso(partes)
    if info and info.get("pid") != os.getpid():
        return info
    return None


@app.get("/api/renders")
def renders_reales():
    """Lo que de verdad está pasando con los renders, mirando el disco: los que hace otra copia de Retimorph
    (aunque esta ventana no los haya lanzado) y los que quedaron a medias (para retomarlos desde cualquier lado)."""
    if time.time() - _renders_cache["t"] < 1.5 and _renders_cache["v"] is not None:
        return _renders_cache["v"]
    activos = {j["proyecto"] for j in TRABAJOS.values() if j["estado"] in ("en cola", "corriendo")}
    externos, cortados = [], []
    for p in _todos_proyectos():
        pid = p["id"]
        partes = _partes_render(pid)
        if not os.path.isdir(partes):
            continue
        otro = _render_de_otro(partes)
        if otro:
            externos.append({"proyecto": pid, "nombre": p["nombre"], "progreso": otro.get("progreso", 0.0),
                             "texto": otro.get("texto", ""), "pid": otro.get("pid")})
            continue
        rp = p.get("render_pendiente")
        if rp and pid not in activos:
            av = render.avance(partes)
            if av and av.get("fraccion", 0) > 0:
                cortados.append({"proyecto": pid, "nombre": p["nombre"], "avance": av, "op": rp.get("op") or {},
                                 "edicion_cambiada": _huella(p["edicion"]) != rp.get("ed")})
    if os.path.isdir(SECS):
        for sid in os.listdir(SECS):
            d = os.path.join(SECS, sid, "partes")
            if not os.path.isdir(d):
                continue
            for clip in os.listdir(d):
                otro = _render_de_otro(os.path.join(d, clip))
                if otro:
                    try:
                        nom = _leer_sec(sid).get("nombre", "Secuencia")
                    except HTTPException:
                        nom = "Secuencia"
                    externos.append({"proyecto": "sec:" + sid, "nombre": nom, "progreso": otro.get("progreso", 0.0),
                                     "texto": otro.get("texto", ""), "pid": otro.get("pid"), "secuencia": True})
    v = {"externos": externos, "cortados": cortados, "copias": len(instancias.listar(RAIZ))}
    _renders_cache.update(t=time.time(), v=v)
    return v


@app.post("/api/renders/detener")
def detener_render_externo(datos: dict = Body(...)):
    """Detiene un render que está haciendo otra copia de Retimorph (las partes hechas quedan para retomarlo)."""
    pid = str(datos.get("proyecto") or "")
    if pid.startswith("sec:"):
        d = os.path.join(_sdir(pid[4:]), "partes")
        carpetas = [os.path.join(d, x) for x in os.listdir(d)] if os.path.isdir(d) else []
    else:
        _leer(pid)
        carpetas = [_partes_render(pid)]
    n = 0
    for c in carpetas:
        if render.en_uso(c):
            render.pedir_parar(c)
            n += 1
    _renders_cache["t"] = 0.0
    if not n:
        raise HTTPException(409, "Ese render ya no está corriendo")
    return {"ok": True}


@app.post("/api/copias/cerrar_otras")
def cerrar_otras_copias():
    """Apaga las otras copias de Retimorph abiertas (las que quedaron de antes); esta sigue."""
    n = instancias.apagar_otros(RAIZ)
    _renders_cache["t"] = 0.0
    return {"cerradas": n}


@app.post("/api/apagar")
def apagar():
    """Cerrar Retimorph: corta los trabajos (las partes hechas quedan para retomar), apaga las demás copias y se
    apaga. El lanzador de Windows, al ver el código 4, cierra también la ventana."""
    def chau():
        time.sleep(0.4)
        for j in TRABAJOS.values():
            if j["estado"] in ("en cola", "corriendo"):
                j["_cancel"].set()
                if getattr(j["_cancel"], "pausa", None) is not None:
                    j["_cancel"].pausa.clear()
        t0 = time.time()
        while time.time() - t0 < 8 and any(j["estado"] == "corriendo" for j in TRABAJOS.values()):
            time.sleep(0.2)
        instancias.apagar_otros(RAIZ)
        instancias.quitar(RAIZ)
        os._exit(4)
    threading.Thread(target=chau, daemon=True).start()
    return {"ok": True}


@app.get("/api/vivo")
def vivo():
    """Para el lanzador: contesta enseguida aunque haya un render corriendo."""
    return {"ok": True, "version": VERSION}


app.mount("/", StaticFiles(directory=os.path.join(APP, "web"), html=True), name="web")


def _puerto_libre(desde=7870):
    for p in range(desde, desde + 50):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    return desde


if __name__ == "__main__":
    import uvicorn
    if os.environ.get("REENCUADRE_AUTOAPAGAR"):
        threading.Thread(target=_autoapagar, args=(max(60, int(os.environ["REENCUADRE_AUTOAPAGAR"])),), daemon=True).start()
    port = int(os.environ.get("PORT") or _puerto_libre())
    PUERTO[0] = port
    # una sola copia por instalación: si ya hay una abierta, avisa dónde y sale (código 3; el lanzador abre esa)
    otras = [e for e in instancias.listar(RAIZ) if e["pid"] != os.getpid()]
    if otras and os.environ.get("REENCUADRE_OTRA_COPIA") != "1":
        print("Retimorph ya está abierto en http://127.0.0.1:%d" % otras[-1]["puerto"], flush=True)
        print("YA_ABIERTO %d" % otras[-1]["puerto"], flush=True)
        sys.exit(3)
    instancias.registrar(RAIZ, port, VERSION)
    atexit.register(instancias.quitar, RAIZ)
    if os.environ.get("REENCUADRE_SIN_ACTUALIZAR") != "1":
        threading.Thread(target=lambda: (time.sleep(8), _buscar_actualizacion()), daemon=True).start()
    g = modelos.info_gpu()
    print("Retimorph %s — GPU: %s — torch %s" % (VERSION, g.get("nombre") or "no (CPU, va a ser lento)", g.get("torch", "?")), flush=True)
    if g.get("motivo"):
        por = {"torch_sin_cuda": "versión sin CUDA: reinstalar", "rosetta": "Python de Intel bajo Rosetta: reinstalar",
               "mps_no_disponible": "PyTorch no ve Metal: actualizar macOS o reinstalar"}.get(g["motivo"], "driver %s: actualizarlo" % g.get("driver"))
        print("  Hay una %s pero PyTorch no la usa (%s)." % (g.get("placa"), por), flush=True)
    print("Running on local URL:  http://127.0.0.1:%d" % port, flush=True)
    if _red_cfg()["activo"]:
        try:
            _red_iniciar()
        except Exception as e:
            print("No se pudo abrir el acceso desde la red: %s" % e, flush=True)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
