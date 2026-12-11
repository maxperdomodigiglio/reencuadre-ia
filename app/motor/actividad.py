"""Actividad de la cámara cuadro a cuadro y sugerencias para el montaje: cámara lenta en los momentos de acción
(flips, giros bruscos, saltos) y recorte del tiempo quieto del principio y del final (antes de despegar, después de
aterrizar o de un choque).

Actividad = velocidad angular de la cámara, en grados por segundo, para cada cuadro del video:
  giroscopio  si el clip tiene giroscopio sincronizado: el giro del sensor llevado al tiempo del video (desfase,
              deriva y sesgo de la sincronización) y promediado dentro de cada cuadro, lo que cancela la vibración de
              los motores.
  video       si no: el movimiento de la imagen entre cuadros en la vista previa (puntos seguidos + transformación
              de semejanza), pasado a grados con un campo de visión aproximado.

Los umbrales salen de cada clip (percentiles), no de un número fijo: en freestyle un flip pasa los 800 °/s, mientras
que en una toma de skate la cámara rara vez gira a más de 150 °/s.
"""
import json
import math
import os
import threading

import numpy as np
from scipy.ndimage import gaussian_filter1d, uniform_filter1d

VERSION = 2
FOV_VIDEO = 90.0          # campo de visión horizontal supuesto para pasar píxeles a grados (solo sin giroscopio)
MAX_PARES = 4000          # sin giroscopio: como mucho tantos pares de cuadros medidos (los clips largos, salteados)
QUIETO_MIN = 12.0         # °/s: por debajo de esto la cámara está quieta (o apoyada) aunque el clip sea muy tranquilo
ACCION_MIN = 120.0        # °/s: un pico menor que esto no es una maniobra
MAX_EVENTOS = 6

_candados = {}
_candado_global = threading.Lock()


def _candado(clave):
    with _candado_global:
        return _candados.setdefault(clave, threading.Lock())


# ---------------------------------------------------------------- actividad
def desde_giroscopio(imu, sinc, fps, n):
    """Velocidad angular (°/s) promedio dentro de cada cuadro, en el tiempo del video. NaN donde no hay datos."""
    t = (np.asarray(imu["t"], float) - float(sinc["offset"])) / (1.0 + float(sinc.get("deriva", 0.0)))
    w = np.asarray(imu["giro"], float) - np.asarray(sinc.get("sesgo", [0.0, 0.0, 0.0]), float)
    if len(t) < 10:
        return None
    orden = np.argsort(t, kind="stable")
    t, w = t[orden], w[orden]
    C = np.vstack([np.zeros((1, 3)), np.cumsum((w[1:] + w[:-1]) * 0.5 * np.diff(t)[:, None], axis=0)])
    a = np.arange(n) / fps
    b = a + 1.0 / fps
    ca = np.stack([np.interp(a, t, C[:, i]) for i in range(3)], -1)
    cb = np.stack([np.interp(b, t, C[:, i]) for i in range(3)], -1)
    dps = np.degrees(np.linalg.norm((cb - ca) * fps, axis=1))
    dps[(a < t[0]) | (b > t[-1])] = np.nan
    return dps


def desde_video(proxy, ancho, alto, fps, n, cancel=None, cortes=()):
    """Velocidad angular aproximada (°/s) de la cámara vista en la imagen. NaN donde no se pudo medir y en los
    cambios de toma (entre dos tomas distintas no hay un movimiento de cámara que medir)."""
    import cv2
    from . import ffm
    aw = 320
    ah = max(2, int(round(aw * alto / max(ancho, 1) / 2)) * 2)
    fov_h = FOV_VIDEO
    fov_v = math.degrees(2 * math.atan(math.tan(math.radians(fov_h / 2)) * ah / aw))
    paso = max(1, int(math.ceil(n / MAX_PARES)))
    dps = np.full(n, np.nan)
    prev, ip = None, -1
    for i, buf in enumerate(ffm.leer(proxy, aw, ah, "gray")):
        if i >= n:
            break
        if i % paso:
            continue
        f = np.frombuffer(buf, np.uint8).reshape(ah, aw)
        if prev is not None and not any(ip < c <= i for c in cortes):
            p0 = cv2.goodFeaturesToTrack(prev, 200, 0.01, 7, blockSize=7)
            if p0 is not None and len(p0) >= 10:
                p1, st, _ = cv2.calcOpticalFlowPyrLK(prev, f, p0, None, winSize=(21, 21), maxLevel=3)
                ok = st[:, 0] == 1
                if ok.sum() >= 10:
                    M, _ = cv2.estimateAffinePartial2D(p0[ok], p1[ok], method=cv2.RANSAC, ransacReprojThreshold=2.0)
                    if M is not None:
                        dx, dy = M[0, 2] / aw * fov_h, M[1, 2] / ah * fov_v
                        giro = math.degrees(math.atan2(M[1, 0], M[0, 0]))
                        por_cuadro = math.sqrt(dx * dx + dy * dy + giro * giro) / (i - ip)
                        dps[ip:i] = por_cuadro * fps
        prev, ip = f, i
        if cancel is not None and i % 200 == 0 and cancel.is_set():
            return None
    return dps


# ---------------------------------------------------------------- sugerencias
def sugerencias(dps, fps):
    """Del recorrido de actividad (°/s por cuadro) saca:
      inicio  [0, f]  tramo quieto del principio para recortar (o None)
      final   [f, n]  tramo quieto del final (o None)
      accion  [{a, b, pico, dps}]  momentos de acción (cuadros de la fuente) para cámara lenta, por orden de tiempo
    """
    x = np.asarray(dps, float)
    n = len(x)
    out = {"inicio": None, "final": None, "accion": [], "tipico": None, "umbral": None}
    ok = np.isfinite(x)
    if n < 2 or ok.sum() < max(10, fps):
        return out
    idx = np.where(ok)[0]
    x = np.interp(np.arange(n), idx, x[idx])
    s = gaussian_filter1d(x, max(1.0, 0.06 * fps), mode="nearest")
    # tiempo quieto al principio y al final (con medio segundo de margen para no cortar el arranque)
    p90 = float(np.percentile(s, 90))
    quieto = max(QUIETO_MIN, 0.12 * p90)
    m = uniform_filter1d(s, max(1, int(round(0.5 * fps))), mode="nearest")
    activos = np.where(m > quieto)[0]
    if not len(activos):
        return out
    margen = int(round(0.6 * fps))
    fa = max(0, int(activos[0]) - margen)
    fb = min(n, int(activos[-1]) + margen + 1)
    if fa >= fps:
        out["inicio"] = [0, fa]
    if n - fb >= fps:
        out["final"] = [fb, n]
    # momentos de acción: picos claros respecto de lo típico del vuelo o la toma
    act = s[fa:fb]
    if len(act) < fps:
        return out
    tipico = float(np.median(act))
    umbral = max(float(np.percentile(act, 92)), 2.5 * tipico, ACCION_MIN)
    out["tipico"], out["umbral"] = round(tipico, 1), round(umbral, 1)
    arriba = np.zeros(n, bool)
    arriba[fa:fb] = s[fa:fb] > umbral
    regiones = []
    i = fa
    while i < fb:
        if not arriba[i]:
            i += 1
            continue
        j = i
        while j < fb and arriba[j]:
            j += 1
        if regiones and i - regiones[-1][1] < 0.35 * fps:
            regiones[-1][1] = j  # pegado al anterior: es la misma maniobra
        else:
            regiones.append([i, j])
        i = j
    eventos = []
    for a, b in regiones:
        if b - a < 0.1 * fps:
            continue
        k = a + int(np.argmax(s[a:b]))
        if s[k] < 1.6 * tipico:
            continue
        medio = min(0.8, max(0.3, (b - a) / 2 / fps + 0.15))
        ea = max(fa, int(round(k - medio * fps)))
        eb = min(fb, int(round(k + medio * fps)) + 1)
        eventos.append({"a": ea, "b": eb, "pico": k, "dps": int(round(s[k]))})
    eventos = sorted(sorted(eventos, key=lambda e: -e["dps"])[:MAX_EVENTOS], key=lambda e: e["a"])
    out["accion"] = eventos
    return out


def _serie_corta(dps, puntos=600):
    x = np.asarray(dps, float)
    if len(x) <= puntos:
        return [None if not np.isfinite(v) else int(round(v)) for v in x], 1
    k = int(math.ceil(len(x) / puntos))
    nn = (len(x) // k) * k
    bloques = x[:nn].reshape(-1, k)
    with np.errstate(all="ignore"):
        mx = np.nanmax(np.where(np.isfinite(bloques), bloques, -1), axis=1)
    return [None if v < 0 else int(round(v)) for v in mx], k


def calcular(carpeta, p, ana, cancel=None):
    """Actividad y sugerencias de un proyecto analizado, con caché en actividad.json (se rehace si cambian la vista
    previa o la sincronización del giroscopio)."""
    from . import giro
    inf = p["info"]
    fps = float(inf["fps"])
    n = int(ana.get("cuadros") or inf.get("cuadros") or 0)
    proxy = os.path.join(carpeta, "proxy.mp4")
    sinc = p.get("giro_sinc")
    con_giro = bool(sinc) and os.path.exists(os.path.join(carpeta, "giro.npz"))
    clave = {"v": VERSION, "n": n, "fps": fps, "giro": sinc if con_giro else None,
             "proxy": os.path.getmtime(proxy) if os.path.exists(proxy) else 0}
    f = os.path.join(carpeta, "actividad.json")
    with _candado(carpeta):
        try:
            with open(f, encoding="utf-8") as fh:
                guardado = json.load(fh)
            if guardado.get("clave") == clave:
                return guardado["datos"]
        except (OSError, ValueError, KeyError):
            pass
        dps, fuente = None, None
        if con_giro:
            imu = giro.leer_guardado(carpeta)
            if imu is not None and imu.get("giro") is not None:
                dps, fuente = desde_giroscopio(imu, sinc, fps, n), "giroscopio"
        if dps is None or not np.isfinite(dps).any():
            if not os.path.exists(proxy):
                raise FileNotFoundError("Falta la vista previa del clip: hay que analizarlo")
            geo = ana.get("geo") or {}
            dps = desde_video(proxy, geo.get("ancho") or inf["ancho"], geo.get("alto") or inf["alto"], fps, n, cancel,
                              [int(c) for c in (ana.get("cortes") or [])[1:-1]])
            fuente = "video"
            if dps is None:
                raise RuntimeError("Cancelado")
        datos = dict(sugerencias(dps, fps), fuente=fuente, fps=fps, cuadros=n)
        datos["serie"], datos["serie_paso"] = _serie_corta(dps)
        tmp = f + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump({"clave": clave, "datos": datos}, fh, separators=(",", ":"))
        os.replace(tmp, f)
        return datos
