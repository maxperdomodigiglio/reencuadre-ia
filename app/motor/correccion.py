"""Corrección de un proyecto: qué lente usar, giroscopio, sincronización y la Geometria lista para usar.

La configuración vive en proyecto.json ("correccion", "giro", "giro_sinc", "lente_video"); el análisis guarda una
copia exacta ("instantánea") para que el render use la misma geometría con la que se analizó.
"""
import hashlib
import json
import os

import numpy as np

from . import geometria as G
from . import giro, lente as L


def lente_para(p, corr, inf):
    """Lente elegido en la corrección (o None si no hace falta)."""
    lc = corr["lente"]
    W, H = inf["ancho"], inf["alto"]
    fuente = lc.get("fuente", "ninguna")
    le = None
    if fuente == "video" and p.get("lente_video"):
        le = L.desde_perfil(p["lente_video"], W, H, "video")
    elif fuente == "base" and lc.get("base_id") is not None:
        try:
            le = L.desde_perfil(L.perfil_db(int(lc["base_id"])), W, H, "base")
        except Exception:
            le = None
    elif fuente == "generico":
        le = L.generico(W, H, float(lc.get("fov", 150)), lc.get("generico", "equidistante"))
    if le is None and estab_posible(p, corr):
        le = L.generico(W, H, float(lc.get("fov", 150)), lc.get("generico", "equidistante"))
    return le


def estab_posible(p, corr):
    return bool(corr["estab"].get("activo")) and bool(p.get("giro"))


def activa(p, corr):
    """¿Esta corrección cambia la imagen? (si no, el análisis va directo sobre la fuente)."""
    corr = G.completar(corr)
    inf = p["info"]
    if corr["estirar"].get("activo") and inf["ancho"] / inf["alto"] < 16 / 9 - 0.02:
        return True
    if estab_posible(p, corr):
        return True
    return corr["lente"].get("fuente", "ninguna") != "ninguna" and float(corr["lente"].get("intensidad", 0)) > 0.001


def _norm(x):
    if isinstance(x, bool) or x is None or isinstance(x, str):
        return x
    if isinstance(x, (int, float)):
        return round(float(x), 6)
    if isinstance(x, dict):
        return {k: _norm(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_norm(v) for v in x]
    return str(x)


def firma(p, corr):
    """Huella de todo lo que cambia la geometría (para saber si hay que volver a analizar)."""
    corr = G.completar(corr)
    d = {"lente": corr["lente"], "estirar": corr["estirar"], "estab": corr["estab"] if estab_posible(p, corr) else None,
         "sinc": p.get("giro_sinc") if estab_posible(p, corr) else None,
         "giro": (p.get("giro") or {}).get("id") if estab_posible(p, corr) else None,
         "lv": bool(p.get("lente_video"))}
    return hashlib.sha1(json.dumps(_norm(d), sort_keys=True, default=str).encode()).hexdigest()[:12]


def instantanea(p, corr, inf, n):
    corr = G.completar(corr)
    le = lente_para(p, corr, inf)
    return {"correccion": corr, "lente": le.a_dict() if le is not None else None,
            "giro_sinc": p.get("giro_sinc") if estab_posible(p, corr) else None,
            "giro_id": (p.get("giro") or {}).get("id"), "n": int(n), "firma": firma(p, corr),
            "aspecto": (p.get("edicion") or {}).get("aspecto", "9:16")}


def construir(inst, inf, carpeta, progreso=None):
    """Geometria a partir de una instantánea (la misma que usó el análisis)."""
    if not inst:
        return None
    corr = G.completar(inst["correccion"])
    le = L.desde_dict(inst["lente"]) if inst.get("lente") else None
    geo = G.Geometria(inf, corr, le)
    if corr["estab"].get("activo") and inst.get("giro_sinc") and le is not None:
        imu = giro.leer_guardado(carpeta)
        if imu is not None:
            asp = {"9:16": 9 / 16, "4:5": 0.8, "1:1": 1.0, "16:9": 16 / 9}.get(inst.get("aspecto", "9:16"), 9 / 16)
            orient = giro.Orientacion(imu, inst["giro_sinc"])
            geo.resumen_estab = geo.preparar_estab(orient, int(inst["n"]), corr["estab"], asp, progreso)
    return geo if geo.activo else None


def n_estimado(p):
    return int(p["info"].get("cuadros", 0) * 1.02) + 30


def detectar(p, ruta, carpeta):
    """Al abrir un video: giroscopio (o cuaterniones) y perfil de lente dentro del archivo. Ajusta valores por defecto."""
    corr = G.completar(p.get("correccion"))
    try:
        d = giro.cargar(ruta, exigir=False)
    except Exception:
        d = None
    if d:
        if d.get("perfil"):
            p["lente_video"] = d["perfil"]
        if d.get("t") is not None:
            d["archivo"] = os.path.basename(ruta)
            d["interno"] = True
            giro.guardar(d, carpeta)
            p["giro"] = _meta(d, True)
            # si la cámara ya estabilizó (HyperSmooth), volver a estabilizar con el giroscopio crudo la mueve de más
            corr["estab"]["activo"] = not (d.get("ajustes") or {}).get("eis")
        p["ajustes_camara"] = d.get("ajustes") or {}
    sugerir_lente(p, corr)
    p["correccion"] = corr
    return p


def _meta(d, interno):
    return {"interno": interno, "archivo": d["archivo"], "camara": d["camara"], "modelo": d["modelo"],
            "tasa": d["tasa"], "duracion": d["duracion"], "accl": d["accl"] is not None, "id": _hash(d),
            "fuente": d.get("fuente", "giroscopio")}


def sugerir_lente(p, corr):
    inf = p["info"]
    if p.get("lente_video"):
        corr["lente"]["fuente"] = "video"
        return
    g = p.get("giro") or {}
    aj = p.get("ajustes_camara") or {}
    s = L.sugerir(g.get("camara"), g.get("modelo"), inf["ancho"], inf["alto"], aj.get("lente_modo"), aj.get("eis")) if g else None
    if s:
        corr["lente"]["fuente"] = "base"
        corr["lente"]["base_id"] = s["id"]
    elif corr["estab"].get("activo"):
        corr["lente"]["fuente"] = "generico"


def _hash(d):
    h = hashlib.sha1()
    h.update(np.asarray(d["t"][:2000]).tobytes())
    h.update(np.asarray(d["giro"][:2000]).tobytes())
    h.update(str(len(d["t"])).encode())
    return h.hexdigest()[:10]


def cargar_archivo_giro(p, ruta, carpeta):
    d = giro.cargar(ruta)
    d["archivo"] = os.path.basename(ruta)
    d["interno"] = False
    giro.guardar(d, carpeta)
    p["giro"] = _meta(d, False)
    p["giro_sinc"] = None
    corr = G.completar(p.get("correccion"))
    corr["estab"]["activo"] = True
    if d.get("perfil") and not p.get("lente_video"):
        p["lente_video"] = d["perfil"]
    if corr["lente"]["fuente"] == "ninguna":
        sugerir_lente(p, corr)
    p["correccion"] = corr
    return p


def sincronizar(p, carpeta, progreso, cancel):
    """Mide el movimiento del video y sincroniza el giroscopio. Guarda el resultado en p['giro_sinc']."""
    corr = G.completar(p.get("correccion"))
    imu = giro.leer_guardado(carpeta)
    if imu is None:
        raise ValueError("Este proyecto no tiene datos de giroscopio")
    inf = p["info"]
    le = lente_para(p, dict(corr, estab=dict(corr["estab"], activo=True)), inf) or L.generico(inf["ancho"], inf["alto"], 150)
    mov = giro.movimiento_video(p["fuente"], inf, le, progreso, cancel)
    progreso(0.88, "Buscando el desfase entre el giroscopio y el video…")
    sc = giro.sincronizar(imu, mov, interno=bool((p.get("giro") or {}).get("interno")), progreso=progreso)
    p["giro_sinc"] = sc
    return sc


def ca_auto(src, inf, le, t):
    """Aberración cromática lateral: escala radial de rojo y azul (en %) que mejor alinea sus bordes con el verde."""
    import cv2
    from . import ffm
    W, H = inf["ancho"], inf["alto"]
    k = min(1.0, 1600.0 / max(W, H))
    aw, ah = int(round(W * k / 2)) * 2, int(round(H * k / 2)) * 2
    b = next(ffm.leer(src, aw, ah, "rgb24", inicio=max(0.0, float(t)), cuadros=1))
    img = np.frombuffer(b, np.uint8).reshape(ah, aw, 3).astype(np.float32)
    cx, cy = (le.cx * k, le.cy * k) if le is not None else (aw / 2.0, ah / 2.0)
    yy, xx = np.mgrid[0:ah, 0:aw].astype(np.float32)
    r = np.hypot(xx - cx, yy - cy)
    zona = r > 0.45 * r.max()

    def grad(c):
        gx = cv2.Sobel(c, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(c, cv2.CV_32F, 0, 1, ksize=3)
        return np.hypot(gx, gy)

    gG = grad(img[..., 1])[zona]
    gG = (gG - gG.mean()) / (gG.std() + 1e-6)
    out = {}
    for nombre, c in (("r", 0), ("b", 2)):
        cand = np.linspace(-0.8, 0.8, 33) / 100.0
        sc = []
        for kk in cand:
            mx = (cx + (xx - cx) * (1 + kk)).astype(np.float32)
            my = (cy + (yy - cy) * (1 + kk)).astype(np.float32)
            ch = cv2.remap(img[..., c], mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            g = grad(ch)[zona]
            g = (g - g.mean()) / (g.std() + 1e-6)
            sc.append(float((g * gG).mean()))
        i = int(np.argmax(sc))
        if 0 < i < len(sc) - 1:
            d = (sc[i - 1] - sc[i + 1]) / (2 * (sc[i - 1] - 2 * sc[i] + sc[i + 1]) + 1e-12)
            best = cand[i] + d * (cand[1] - cand[0])
        else:
            best = cand[i]
        out[nombre] = round(float(best) * 100.0, 3)
    return out
