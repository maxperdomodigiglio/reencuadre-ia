"""Plan de tiempo: con qué cuadros de la fuente se arma cada cuadro de salida.

Cada cuadro de salida es (a, b, t, s):
  a, b  cuadros reales de la fuente; si t > 0 se genera el intermedio con optical flow (RIFE)
  t     posición entre a y b (0..1)
  s     posición en la línea de tiempo original (para el encuadre)

- arreglar: las rampas de cámara lenta hechas repitiendo cuadros se rehacen con una curva de velocidad
  suave y cuadros intermedios reales.
- fps_salida: convierte a más cuadros por segundo (por ejemplo 30 → 60) generando los intermedios.
- lenta: cámara lenta x2 / x4 con cuadros intermedios (todo el video).
- montaje: lista de tramos de la fuente [a, b) (en cuadros) en el orden del video final: borrar, repetir y reordenar.
- velocidad: curva de velocidad dibujada sobre el montaje (puntos t en segundos del montaje, v): rampas de cámara
  lenta o rápida solo donde las marcás; los cuadros intermedios se generan con optical flow en esos tramos.
"""
import math
from fractions import Fraction

import numpy as np
from scipy.ndimage import gaussian_filter1d


VEL_MIN, VEL_MAX = 0.05, 8.0


def curva_activa(vel):
    pts = (vel or {}).get("puntos") or []
    return any(abs(float(p.get("v", 1.0)) - 1.0) > 1e-3 for p in pts)


def velocidad_en(vel, t):
    """Velocidad (1 = normal) en los tiempos t (segundos de la fuente). Entre puntos: rampa suave o lineal."""
    t = np.asarray(t, float)
    pts = sorted(((float(p["t"]), float(np.clip(p["v"], VEL_MIN, VEL_MAX))) for p in (vel or {}).get("puntos") or []))
    if not pts:
        return np.ones_like(t)
    ts = np.array([p[0] for p in pts])
    vs = np.log(np.array([p[1] for p in pts]))
    if len(pts) == 1:
        return np.full_like(t, math.exp(vs[0]))
    i = np.clip(np.searchsorted(ts, t, side="right") - 1, 0, len(ts) - 2)
    u = np.clip((t - ts[i]) / np.maximum(ts[i + 1] - ts[i], 1e-9), 0, 1)
    if (vel or {}).get("curva", "suave") == "suave":
        u = u * u * (3 - 2 * u)
    return np.exp(vs[i] + (vs[i + 1] - vs[i]) * u)


def montaje_de(edicion, n, fps):
    """Tramos [(a, b)] en cuadros de la fuente, en el orden del video final (de 'montaje' o de los 'recortes' viejos)."""
    m = (edicion or {}).get("montaje")
    segs = []
    if m:
        for x in m:
            a, b = int(round(float(x["a"]))), int(round(float(x["b"])))
            a, b = max(0, min(a, n)), max(0, min(b, n))
            if b > a:
                segs.append((a, b))
        return segs
    rec = sorted((float(a), float(b)) for a, b in (edicion or {}).get("recortes", []) if float(b) > float(a))
    t = 0
    fps = float(fps)
    for a, b in rec:
        fa, fb = int(round(a * fps)), int(round(b * fps))
        if fa > t:
            segs.append((t, min(fa, n)))
        t = max(t, fb)
    if t < n:
        segs.append((t, n))
    return [x for x in segs if x[1] > x[0]]


TRANSICIONES = ("corte", "fundido", "negro", "blanco", "barrido")


def transicion_de(trans):
    """{tipo, dur} válido o None (corte seco)."""
    t = trans or {}
    tipo = t.get("tipo", "corte")
    dur = float(t.get("dur", 0.5) or 0)
    if tipo not in TRANSICIONES or tipo == "corte" or dur <= 0.02:
        return None
    return {"tipo": tipo, "dur": min(dur, 3.0)}


def ventanas_transicion(segs, fps, trans):
    """Para cada unión del montaje: (posición de la unión, medio ancho) en cuadros del montaje. El ancho se achica si
    alguno de los dos tramos es más corto que la transición."""
    tr = transicion_de(trans)
    if tr is None or len(segs) < 2:
        return []
    largos = [b - a for a, b in segs]
    P = np.r_[0.0, np.cumsum(largos)]
    half = tr["dur"] * float(fps) / 2.0
    return [(float(P[j + 1]), min(half, largos[j] / 2.0, largos[j + 1] / 2.0)) for j in range(len(segs) - 1)]


def posiciones(n, fps, out_fps, lenta=1, vel=None, segs=None, trans=None, detalle=False):
    """Posición en la fuente (en cuadros, fraccional) de cada cuadro de salida, recorriendo el montaje.
    Con detalle=True devuelve además, para los cuadros dentro de una transición: (alfa, posición del otro tramo,
    lado) — alfa va de 0 (todo el tramo que termina) a 1 (todo el que empieza); el otro tramo se toma de lo que sigue
    o precede al corte en la fuente (los "márgenes"), así el video no cambia de duración."""
    fps, out_fps = float(fps), float(out_fps)
    segs = segs if segs is not None else [(0, n)]
    if not segs:
        return np.zeros(0)
    largos = np.array([b - a for a, b in segs], float)
    P = np.r_[0.0, np.cumsum(largos)]
    L = P[-1]
    if not curva_activa(vel):
        paso = fps / out_fps / max(1, int(lenta))
        p = np.arange(0.0, L - 1 + 1e-9, paso) if L > 1 else np.zeros(1)
    else:
        h = 1.0 / (fps * 8.0)
        u = np.arange(0.0, (L - 1) / fps + h, h)
        v = velocidad_en(vel, u) / max(1, int(lenta))
        tau = np.r_[0.0, np.cumsum(0.5 * (1 / v[1:] + 1 / v[:-1]) * h)]
        k = np.arange(0.0, tau[-1] + 1e-9, 1.0 / out_fps)
        p = np.minimum(np.interp(k, tau, u) * fps, L - 1)
    i = np.clip(np.searchsorted(P, p, side="right") - 1, 0, len(segs) - 1)
    A = np.array([a for a, _ in segs], float)
    B = np.array([b for _, b in segs], float)
    src = np.minimum(A[i] + (p - P[i]), B[i] - 1)
    if not detalle:
        return src
    alfa = np.full(len(p), np.nan)
    otro = np.full(len(p), np.nan)
    for j, (c, h) in enumerate(ventanas_transicion(segs, fps, trans)):
        if h < 0.5:
            continue
        en = (p >= c - h) & (p < c + h)
        if not en.any():
            continue
        alfa[en] = (p[en] - (c - h)) / (2 * h)
        antes = en & (p < c)
        despues = en & (p >= c)
        otro[antes] = np.clip(A[j + 1] + (p[antes] - c), 0, n - 1)       # lo que hay antes del tramo que empieza
        otro[despues] = np.clip(B[j] - 1 + (p[despues] - c) + 1, 0, n - 1)  # lo que sigue al tramo que termina
    return src, alfa, otro


def duracion_montaje(segs):
    return sum(b - a for a, b in segs)


def plan(n, fps, cortes, repetidos, arreglar=True, fps_salida=None, lenta=1, montaje=None, max_rep=4, velocidad=None,
         transiciones=None):
    fps = Fraction(fps)
    rep = np.zeros(n, bool)
    if arreglar and len(repetidos):
        idx = np.asarray(repetidos, int)
        rep[idx[idx < n]] = True
    U, TAU = [], []
    n_rep = 0
    for A, B in zip(cortes[:-1], cortes[1:]):
        r = rep[A:B].copy()
        # solo rachas cortas dentro de la toma (las largas son congelados a propósito)
        j = 0
        while j < len(r):
            if r[j]:
                e = j
                while e < len(r) and r[e]:
                    e += 1
                if (e - j) > max_rep or e >= len(r) or j == 0:
                    r[j:e] = False
                j = e
            else:
                j += 1
        n_rep += int(r.sum())
        u = np.arange(A, B)[~r]
        if len(u) == 0:
            u = np.array([A])
        c = np.arange(len(u), dtype=float)
        tau = np.interp(np.arange(A, B), u, c)
        if r.any() and len(u) > 2:
            pad = 30
            left = tau[0] - (tau[1] - tau[0]) * np.arange(pad, 0, -1)
            right = tau[-1] + (tau[-1] - tau[-2]) * np.arange(1, pad + 1)
            tau = gaussian_filter1d(np.r_[left, tau, right], 4.0)[pad:-pad]
            tau = np.maximum.accumulate(np.clip(tau, 0, c[-1]))
        U.append(u)
        TAU.append(tau)
    out_fps = Fraction(fps_salida) if fps_salida else fps
    pos, alfa, otro = posiciones(n, fps, out_fps, lenta, velocidad, montaje, transiciones, detalle=True)
    tr = transicion_de(transiciones)
    cortes_a = np.array(cortes)
    plan_ = []

    def fuente_de(s):
        si = int(np.clip(np.searchsorted(cortes_a, math.floor(s + 1e-6), side="right") - 1, 0, len(U) - 1))
        A, B = cortes[si], cortes[si + 1]
        u, tau = U[si], TAU[si]
        tv = float(np.interp(s, np.arange(A, B), tau))
        f = int(math.floor(tv))
        t = tv - f
        if f >= len(u) - 1:
            a = b = int(u[-1])
            t = 0.0
        else:
            a, b = int(u[f]), int(u[f + 1])
        if t < 0.03:
            return (a, a, 0.0, s)
        if t > 0.97:
            return (b, b, 0.0, s)
        return (a, b, round(t, 4), s)

    for k, s in enumerate(pos.tolist()):
        item = fuente_de(s)
        if tr is not None and not np.isnan(alfa[k]):
            x = {"tipo": tr["tipo"], "alfa": round(float(alfa[k]), 4), "lado": "A" if alfa[k] < 0.5 else "B"}
            # el lado sale de la posición respecto del corte: antes del corte, el tramo que termina es el principal
            if tr["tipo"] in ("fundido", "barrido") and not np.isnan(otro[k]):
                x["otro"] = fuente_de(float(otro[k]))
            item = item + (x,)
        plan_.append(item)
    return plan_, out_fps, n_rep
