"""Plan de tiempo: con qué cuadros de la fuente se arma cada cuadro de salida.

Cada cuadro de salida es (a, b, t, s):
  a, b  cuadros reales de la fuente; si t > 0 se genera el intermedio con optical flow (RIFE)
  t     posición entre a y b (0..1)
  s     posición en la línea de tiempo original (para el encuadre y los recortes)

- arreglar: las rampas de cámara lenta hechas repitiendo cuadros se rehacen con una curva de velocidad
  suave y cuadros intermedios reales.
- fps_salida: convierte a más cuadros por segundo (por ejemplo 30 → 60) generando los intermedios.
- lenta: cámara lenta x2 / x4 con cuadros intermedios (todo el video).
- velocidad: curva de velocidad dibujada en la línea de tiempo (puntos t, v): rampas de cámara lenta o rápida solo
  donde las marcás; los cuadros intermedios se generan con optical flow en esos tramos.
"""
import math
from fractions import Fraction

import numpy as np
from scipy.ndimage import gaussian_filter1d


def _en_recorte(seg, recortes):
    for a, b in recortes:
        if a <= seg < b:
            return True
    return False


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


def posiciones(n, fps, out_fps, lenta=1, vel=None):
    """Posición en la fuente (en cuadros, fraccional) de cada cuadro de salida."""
    fps, out_fps = float(fps), float(out_fps)
    if not curva_activa(vel):
        paso = fps / out_fps / max(1, int(lenta))
        total = int(math.floor((n - 1) / paso)) + 1
        return np.arange(total) * paso
    h = 1.0 / (fps * 8.0)
    u = np.arange(0.0, (n - 1) / fps + h, h)
    v = velocidad_en(vel, u) / max(1, int(lenta))
    tau = np.r_[0.0, np.cumsum(0.5 * (1 / v[1:] + 1 / v[:-1]) * h)]
    k = np.arange(0.0, tau[-1] + 1e-9, 1.0 / out_fps)
    return np.minimum(np.interp(k, tau, u) * fps, n - 1)


def plan(n, fps, cortes, repetidos, arreglar=True, fps_salida=None, lenta=1, recortes=(), max_rep=4, velocidad=None):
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
    pos = posiciones(n, fps, out_fps, lenta, velocidad)
    cortes_a = np.array(cortes)
    rec = [(float(a), float(b)) for a, b in recortes]
    f_fps = float(fps)
    plan_ = []
    for s in pos.tolist():
        if rec and _en_recorte(s / f_fps, rec):
            continue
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
            plan_.append((a, a, 0.0, s))
        elif t > 0.97:
            plan_.append((b, b, 0.0, s))
        else:
            plan_.append((a, b, round(t, 4), s))
    return plan_, out_fps, n_rep


def tramos_conservados(duracion, recortes):
    """Intervalos [a, b) que quedan después de sacar los recortes (para cortar el audio igual)."""
    rec = sorted((max(0.0, float(a)), min(duracion, float(b))) for a, b in recortes if b > a)
    out, t = [], 0.0
    for a, b in rec:
        if a > t:
            out.append((t, a))
        t = max(t, b)
    if t < duracion:
        out.append((t, duracion))
    return out
