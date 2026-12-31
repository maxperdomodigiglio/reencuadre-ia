"""Análisis de un video: proxy para el editor, cortes de toma, cuadros repetidos y seguimiento de sujetos.

Resultado en la carpeta del proyecto:
  proxy.mp4          video liviano para el editor (960 px, buscable cuadro a cuadro)
  analisis.json      cortes, cuadros repetidos, resumen de cada sujeto
  muestras.json      cajas de cada sujeto por muestra (para dibujar y calcular el encuadre)
  miniaturas/ID.jpg  mejor recorte de cada sujeto
"""
import json
import os
import subprocess
import time

import cv2
import numpy as np

from . import ffm
from .regulador import Regulador

CLASES = {0: "persona", 1: "bici", 2: "auto", 3: "moto", 5: "colectivo", 7: "camión", 8: "bote", 16: "perro",
          17: "caballo", 30: "esquís", 31: "snowboard", 32: "pelota", 36: "skate", 37: "tabla de surf"}
VERSION = 1


class Cancelado(Exception):
    pass


def _tam_analisis(w, h, lado=960):
    if w >= h:
        aw, ah = lado, int(round(lado * h / w / 2)) * 2
    else:
        aw, ah = int(round(lado * w / h / 2)) * 2, lado
    return aw, ah


def detectar_cortes(hd, min_len):
    """hd: diferencia de histograma entre cuadros consecutivos (0..1). Devuelve inicios de toma + final."""
    from scipy.ndimage import median_filter
    n = len(hd)
    if n < 3:
        return [0, n]
    med = median_filter(hd, size=31, mode="nearest")
    cand = np.where((hd > 0.45) | ((hd > 0.28) & (hd > 4 * med + 0.05)))[0]
    cortes = [0]
    for i in cand:
        if i == 0:
            continue
        if i - cortes[-1] >= min_len:
            cortes.append(int(i))
        elif len(cortes) > 1 and hd[i] > hd[cortes[-1]]:
            cortes[-1] = int(i)
    if n - cortes[-1] < min_len and len(cortes) > 1:
        cortes.pop()
    cortes.append(n)
    return cortes


def pasada_rapida(src, inf, progreso, cancel):
    """Un solo recorrido a baja resolución: diferencias de histograma (cortes) y de luminancia (repetidos)."""
    sw, sh = (160, 90) if inf["ancho"] >= inf["alto"] else (90, 160)
    hists, grises = [], []
    total = max(1, inf["cuadros"])
    for i, b in enumerate(ffm.leer(src, sw, sh, "bgr24")):
        f = np.frombuffer(b, np.uint8).reshape(sh, sw, 3)
        hsv = cv2.cvtColor(f, cv2.COLOR_BGR2HSV)
        hh = cv2.calcHist([hsv], [0, 1, 2], None, [16, 8, 8], [0, 180, 0, 256, 0, 256]).ravel()
        hists.append(hh / max(hh.sum(), 1))
        grises.append(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY))
        if i % 200 == 0:
            if cancel.is_set():
                raise Cancelado()
            progreso(0.05 + 0.15 * min(1.0, i / total), "Buscando cortes y cuadros repetidos… %d/%d" % (i, total))
    n = len(grises)
    if n == 0:
        raise ValueError("No se pudo decodificar el video")
    H = np.array(hists, np.float32)
    G = np.array(grises, np.float32)
    hd = np.r_[1.0, 0.5 * np.abs(np.diff(H, axis=0)).sum(1)]
    gd = np.r_[99.0, np.abs(np.diff(G, axis=0)).mean((1, 2))]
    fps = inf["fps"]
    cortes = detectar_cortes(hd, max(6, int(0.3 * fps)))
    rep = gd < 0.35
    rep[0] = False
    for c in cortes[:-1]:
        rep[c] = False
    return n, cortes, rep


def hacer_proxy(src, dst, inf):
    aw, ah = _tam_analisis(inf["ancho"], inf["alto"])
    args = ["-hide_banner", "-v", "error", "-y", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=%d:%d" % (aw, ah),
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-g", "12", "-keyint_min", "1", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", dst]
    return ffm.popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def proxy_desde_tuberia(src, dst, inf, aw, ah):
    """Proxy armado con cuadros que manda la app (ya corregidos), con el audio de la fuente."""
    args = ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "%dx%d" % (aw, ah),
            "-framerate", "%d/%d" % (inf["fps_num"], inf["fps_den"]), "-i", "-", "-i", src, "-map", "0:v:0", "-map", "1:a:0?",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-g", "12", "-keyint_min", "1", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", dst]
    return ffm.popen(args, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def _cerca_de_pies(p, b):
    x1, y1, x2, y2 = p
    w, h = x2 - x1, y2 - y1
    ux, uy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
    return (x1 - 0.6 * w) <= ux <= (x2 + 0.6 * w) and (y1 + 0.35 * h) <= uy <= (y2 + 0.6 * h)


def seguimiento(src, inf, n, cortes, modelos, dispositivo, carpeta, progreso, cancel, cuadros=None, proxy=None):
    """cuadros: iterador opcional de (índice, BGR) ya corregidos al tamaño de análisis (espacio corregido inf)."""
    w, h = inf["ancho"], inf["alto"]
    aw, ah = _tam_analisis(w, h)
    esc = w / aw
    paso = 2 if inf["fps"] > 40 else 1
    modelo = modelos.yolo()
    toma_de = np.searchsorted(np.array(cortes), np.arange(n), side="right") - 1
    muestras = []
    mejores = {}
    pistas = {}
    toma_actual = -1
    cuda = dispositivo.startswith("cuda")
    ult = {"f": 0.0}
    reg = Regulador(True, cancel, lambda t: progreso(ult["f"], t))  # frena o pausa si la GPU se recalienta; pausa a mano
    t0 = time.time()
    fuente = cuadros if cuadros is not None else enumerate(ffm.leer(src, aw, ah, "bgr24"))
    for i, b in fuente:
        if i >= n:
            break
        if proxy is not None:
            arr = b if isinstance(b, np.ndarray) else np.frombuffer(b, np.uint8)
            proxy.stdin.write(np.ascontiguousarray(arr).tobytes())
        if i % paso:
            continue
        f = b if isinstance(b, np.ndarray) else np.frombuffer(b, np.uint8).reshape(ah, aw, 3)
        toma = int(toma_de[i])
        if toma != toma_actual:
            pred = getattr(modelo, "predictor", None)
            for tr in (getattr(pred, "trackers", None) or []):
                tr.reset()
            toma_actual = toma
        r = modelo.track(f, persist=True, tracker="bytetrack.yaml", classes=list(CLASES), conf=0.15, iou=0.5, imgsz=960,
                         device=dispositivo, half=cuda, verbose=False)[0]
        dets = []
        bx = r.boxes
        if bx is not None and len(bx):
            ids = bx.id.int().tolist() if bx.id is not None else [None] * len(bx)
            for c, p, xy, tid in zip(bx.cls.int().tolist(), bx.conf.tolist(), bx.xyxy.tolist(), ids):
                if tid is None:
                    continue
                gid = (toma + 1) * 10000 + int(tid)
                x1, y1, x2, y2 = [v * esc for v in xy]
                dets.append([gid, int(c), round(float(p), 2), int(x1), int(y1), int(x2), int(y2)])
                area = (x2 - x1) * (y2 - y1) / (w * h)
                st = pistas.setdefault(gid, {"id": gid, "clase": int(c), "toma": toma, "n": 0, "k0": len(muestras),
                                             "k1": len(muestras), "area": 0.0, "centro": 0.0, "tabla": 0})
                st["n"] += 1
                st["k1"] = len(muestras)
                st["area"] += area
                st["centro"] += 1.0 - min(abs((x1 + x2) / 2 - w / 2) / (w / 2), 1.0)
                sc = area * p
                if sc > mejores.get(gid, (0, None))[0]:
                    ax1, ay1, ax2, ay2 = [int(v) for v in xy]
                    pw, ph = (ax2 - ax1) * 0.15, (ay2 - ay1) * 0.15
                    crop = f[max(0, int(ay1 - ph)):min(ah, int(ay2 + ph)), max(0, int(ax1 - pw)):min(aw, int(ax2 + pw))]
                    if crop.size:
                        s = 128.0 / max(crop.shape[0], crop.shape[1])
                        mejores[gid] = (sc, cv2.resize(crop, (max(1, int(crop.shape[1] * s)), max(1, int(crop.shape[0] * s))),
                                                       interpolation=cv2.INTER_AREA))
        # personas con una tabla cerca de los pies (skate, surf, snowboard)
        tablas = [d for d in dets if d[1] in (36, 37, 31)]
        for d in dets:
            if d[1] == 0 and any(_cerca_de_pies(d[3:7], t[3:7]) for t in tablas):
                pistas[d[0]]["tabla"] += 1
        muestras.append(dets)
        reg.paso()
        if len(muestras) % 25 == 0:
            if cancel.is_set():
                raise Cancelado()
            k = len(muestras)
            tot = max(1, n // paso)
            vel = k / max(1e-6, time.time() - t0)
            rt = reg.texto()
            ult["f"] = 0.2 + 0.78 * min(1.0, k / tot)
            progreso(ult["f"], "Reconociendo sujetos… %d/%d (%.0f cuadros/s)%s" % (k, tot, vel,
                                                                                                    " · " + rt if rt else ""))
    os.makedirs(os.path.join(carpeta, "miniaturas"), exist_ok=True)
    for gid, (_, img) in mejores.items():
        cv2.imwrite(os.path.join(carpeta, "miniaturas", "%d.jpg" % gid), img, [cv2.IMWRITE_JPEG_QUALITY, 85])
    for st in pistas.values():
        st["area"] = round(st["area"] / st["n"], 5)
        st["centro"] = round(st["centro"] / st["n"], 3)
        st["tabla"] = round(st["tabla"] / st["n"], 3)
        st["nombre"] = CLASES.get(st["clase"], "objeto")
    return paso, muestras, pistas


def analizar(src, inf, carpeta, modelos, dispositivo, progreso, cancel, geo=None, extra=None):
    """geo: Geometria activa (lente/estabilización/estirado) -> el análisis y la vista previa quedan corregidos."""
    os.makedirs(carpeta, exist_ok=True)
    progreso(0.01, "Creando vista previa liviana…")
    proxy_tmp = os.path.join(carpeta, "proxy.tmp.mp4")
    corr = geo is not None and geo.activo
    inf_a = dict(inf, ancho=geo.Wc, alto=geo.Hc) if corr else inf
    aw, ah = _tam_analisis(inf_a["ancho"], inf_a["alto"])
    pp = proxy_desde_tuberia(src, proxy_tmp, inf, aw, ah) if corr else hacer_proxy(src, proxy_tmp, inf)
    try:
        n, cortes, rep = pasada_rapida(src, inf, progreso, cancel)
        cuadros = geo.cuadros(src, inf, aw, ah, dev=dispositivo) if corr else None
        paso, muestras, pistas = seguimiento(src, inf_a, n, cortes, modelos, dispositivo, carpeta, progreso, cancel,
                                             cuadros, pp if corr else None)
        progreso(0.99, "Terminando la vista previa…")
        # communicate() cierra la entrada del proxy (cerrarla antes rompe en Mac y Linux con Python 3.11:
        # "flush of closed file")
        err = pp.communicate()[1]
        if pp.returncode != 0:
            raise RuntimeError("FFmpeg no pudo crear la vista previa: %s" % (err or b"").decode("utf-8", "ignore")[-400:])
        # en Windows no se puede reemplazar mientras el editor lo está leyendo: se reintenta hasta que lo suelta
        for intento in range(60):
            try:
                os.replace(proxy_tmp, os.path.join(carpeta, "proxy.mp4"))
                break
            except PermissionError:
                if intento == 59:
                    raise ValueError("Otra ventana tiene abierta la vista previa de este clip: cerrala y volvé a analizar")
                time.sleep(0.5)
    except BaseException:
        try:
            pp.kill()
        except Exception:
            pass
        raise
    with open(os.path.join(carpeta, "muestras.json"), "w") as fh:
        json.dump(muestras, fh, separators=(",", ":"))
    res = {"version": VERSION, "cuadros": n, "paso": paso, "cortes": cortes,
           "repetidos": [int(i) for i in np.where(rep)[0]], "pistas": pistas,
           "geo": {"ancho": inf_a["ancho"], "alto": inf_a["alto"], "corregido": bool(corr)}}
    if extra:
        res.update(extra)
    with open(os.path.join(carpeta, "analisis.json"), "w") as fh:
        json.dump(res, fh, separators=(",", ":"))
    return res
