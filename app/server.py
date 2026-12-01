"""Reencuadre IA — servidor local (FastAPI) + editor web.

Abrí la URL que muestra la terminal (Pinokio la abre con "Abrir Reencuadre IA").
"""
import json
import os
import re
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

from fastapi import FastAPI, File, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

from motor import analisis, encuadre, ffm, modelos, render  # noqa: E402

PROY = os.path.join(RAIZ, "proyectos")
SALIDAS = os.path.join(RAIZ, "salidas")
ENTRADA = os.path.join(RAIZ, "entrada")
for d in (PROY, SALIDAS, ENTRADA):
    os.makedirs(d, exist_ok=True)

EXT_VIDEO = (".mp4", ".mov", ".mkv", ".avi", ".m4v", ".mts", ".m2ts", ".webm", ".lrv", ".insv")
VERSION = "1.0.0"

app = FastAPI(title="Reencuadre IA")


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
    os.makedirs(os.path.join(PROY, pid))
    p = {"id": pid, "nombre": nombre, "fuente": ruta, "copiado": copiado, "creado": time.time(), "info": inf,
         "estado": "nuevo", "edicion": {"aspecto": "9:16", "tomas": {}, "cambios": [], "anclas": [], "recortes": []}}
    _guardar(p)
    return p


@app.get("/api/sistema")
def sistema():
    return {"version": VERSION, "gpu": modelos.info_gpu(), "encoders": ffm.encoders(), "ffmpeg": ffm.version(),
            "carpetas": {"entrada": ENTRADA, "salidas": SALIDAS}}


@app.get("/api/entrada")
def listar_entrada():
    out = []
    for f in sorted(os.listdir(ENTRADA)):
        if f.lower().endswith(EXT_VIDEO):
            fp = os.path.join(ENTRADA, f)
            out.append({"nombre": f, "ruta": fp, "mb": round(os.path.getsize(fp) / 2 ** 20, 1)})
    return out


@app.get("/api/proyectos")
def listar():
    out = []
    for pid in os.listdir(PROY):
        f = os.path.join(PROY, pid, "proyecto.json")
        if os.path.exists(f):
            try:
                with open(f, encoding="utf-8") as fh:
                    p = json.load(fh)
                out.append({"id": p["id"], "nombre": p["nombre"], "estado": p["estado"], "creado": p["creado"],
                            "duracion": p["info"]["duracion"]})
            except Exception:
                pass
    return sorted(out, key=lambda x: -x["creado"])


@app.post("/api/proyectos/ruta")
async def crear_desde_ruta(req: Request):
    body = await req.json()
    ruta = (body.get("ruta") or "").strip().strip('"').strip("'")
    if not ruta or not os.path.isfile(ruta):
        raise HTTPException(400, "No encuentro ese archivo: %s" % ruta)
    try:
        p = _nuevo_proyecto(os.path.abspath(ruta), os.path.basename(ruta), False)
    except Exception as e:
        raise HTTPException(400, "No pude leer el video: %s" % e)
    return p


@app.post("/api/proyectos/subir")
async def crear_desde_subida(archivo: UploadFile = File(...)):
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
        return _nuevo_proyecto(dst, nombre, True)
    except Exception as e:
        os.remove(dst)
        raise HTTPException(400, "No pude leer el video: %s" % e)


@app.get("/api/proyectos/{pid}")
def ver(pid: str):
    p = _leer(pid)
    if p["estado"] == "listo":
        ana, _, _ = _analisis(pid)
        p["analisis"] = {"cuadros": ana["cuadros"], "paso": ana["paso"], "cortes": ana["cortes"],
                         "repetidos": len(ana["repetidos"]), "pistas": list(ana["pistas"].values())}
    return p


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
    ed.setdefault("tomas", {})
    p["edicion"] = ed
    _guardar(p)
    ana, mu, cache = _analisis(pid)
    tray = encuadre.calcular(p["info"], ana, mu, ed, cache)
    return encuadre.para_cliente(p["info"], tray)


@app.get("/api/proyectos/{pid}/trayectoria")
def trayectoria(pid: str):
    p = _leer(pid)
    ana, mu, cache = _analisis(pid)
    tray = encuadre.calcular(p["info"], ana, mu, p["edicion"], cache)
    return encuadre.para_cliente(p["info"], tray)


# ------------------------------------------------------------------ trabajos (uno a la vez: comparten la GPU)
TRABAJOS = {}
_cola = []
_cola_cv = threading.Condition()


def _nuevo_trabajo(tipo, pid, datos=None):
    j = {"id": uuid.uuid4().hex[:10], "tipo": tipo, "proyecto": pid, "estado": "en cola", "progreso": 0.0,
         "texto": "Esperando turno…", "creado": time.time(), "datos": datos or {}, "resultado": None, "error": None}
    j["_cancel"] = threading.Event()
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

    p = _leer(pid)
    if j["tipo"] == "analizar":
        p["estado"] = "analizando"
        _guardar(p)
        try:
            res = analisis.analizar(p["fuente"], p["info"], _pdir(pid), modelos.Modelos(), modelos.dispositivo(), prog,
                                    j["_cancel"])
            p = _leer(pid)
            p["info"]["cuadros"] = res["cuadros"]
            p["estado"] = "listo"
            _guardar(p)
            _datos.pop(pid, None)
            j["resultado"] = {"cortes": len(res["cortes"]) - 1, "repetidos": len(res["repetidos"]), "sujetos": len(res["pistas"])}
        except BaseException:
            p = _leer(pid)
            p["estado"] = "nuevo"
            _guardar(p)
            raise
    elif j["tipo"] == "render":
        ana, mu, cache = _analisis(pid)
        op = j["datos"]
        base = re.sub(r"[^\w\-]+", "_", os.path.splitext(p["nombre"])[0])[:60]
        nom = "%s_%s_%s_%s.mp4" % (base, op.get("aspecto", "9:16").replace(":", "x"), op.get("res", "1080"),
                                   time.strftime("%Y%m%d-%H%M%S"))
        salida = os.path.join(SALIDAS, nom)
        prog(0.0, "Preparando modelos…")
        r = render.renderizar(p["fuente"], p["info"], ana, mu, p["edicion"], op, salida, prog, j["_cancel"], cache)
        r["nombre"] = nom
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
        try:
            _ejecutar(j)
            j["estado"] = "listo"
            j["progreso"] = 1.0
            j["texto"] = "Listo"
        except (analisis.Cancelado, render.Cancelado):
            j["estado"] = "cancelado"
            j["texto"] = "Cancelado"
        except Exception as e:
            traceback.print_exc()
            j["estado"] = "error"
            j["error"] = str(e)
            j["texto"] = "Error: %s" % e
        finally:
            j["fin"] = time.time()
            try:
                import torch
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass


threading.Thread(target=_trabajador, daemon=True).start()


@app.post("/api/proyectos/{pid}/analizar")
def analizar(pid: str):
    _leer(pid)
    for j in TRABAJOS.values():
        if j["proyecto"] == pid and j["tipo"] == "analizar" and j["estado"] in ("en cola", "corriendo"):
            return _publico(j)
    return _publico(_nuevo_trabajo("analizar", pid))


@app.post("/api/proyectos/{pid}/render")
async def renderizar(pid: str, req: Request):
    op = await req.json()
    p = _leer(pid)
    if p["estado"] != "listo":
        raise HTTPException(409, "Primero analizá el video")
    return _publico(_nuevo_trabajo("render", pid, op))


@app.get("/api/trabajos")
def trabajos():
    return [_publico(j) for j in sorted(TRABAJOS.values(), key=lambda j: -j["creado"])][:30]


@app.get("/api/trabajos/{jid}")
def trabajo(jid: str):
    j = TRABAJOS.get(jid)
    if not j:
        raise HTTPException(404)
    return _publico(j)


@app.post("/api/trabajos/{jid}/cancelar")
def cancelar(jid: str):
    j = TRABAJOS.get(jid)
    if not j:
        raise HTTPException(404)
    j["_cancel"].set()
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
        if f.lower().endswith(".mp4") and not f.endswith(".tmp.mp4"):
            out.append({"nombre": f, "mb": round(os.path.getsize(fp) / 2 ** 20, 1), "fecha": os.path.getmtime(fp)})
    return sorted(out, key=lambda x: -x["fecha"])


@app.get("/salidas/{nombre}")
def bajar(nombre: str, req: Request):
    fp = os.path.join(SALIDAS, os.path.basename(nombre))
    if not os.path.exists(fp):
        raise HTTPException(404)
    return _rango(fp, req, "video/mp4")


@app.post("/api/salidas/{nombre}/mostrar")
def mostrar(nombre: str):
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
    port = int(os.environ.get("PORT") or _puerto_libre())
    print("Reencuadre IA %s — GPU: %s" % (VERSION, modelos.info_gpu().get("nombre") or "no (CPU, va a ser lento)"), flush=True)
    print("Running on local URL:  http://127.0.0.1:%d" % port, flush=True)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
