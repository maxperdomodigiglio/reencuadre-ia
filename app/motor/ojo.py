"""Gran angular vertical: que en una salida angosta (9:16 desde 16:9 o 4:3) entre casi todo el ancho del cuadro.

La escena entera se aleja, como con un lente más abierto: en el centro la escala baja m veces, igual a lo ancho que a
lo alto (nada se deforma en el medio). A lo alto no hay más imagen que la del cuadro, así que el cielo y el piso se
estiran cada vez más hacia los bordes de arriba y de abajo (y = atan(b·v)/atan(b)) hasta llenar la salida; a lo ancho
los costados se comprimen hacia el borde (x proporcional a tan(a·u)). Nunca se pide imagen fuera del alto del recuadro:
no aparecen bordes negros.

Coordenadas normalizadas de la salida: u, v en [-1, 1] (centro del recuadro = 0). Devuelve x, y en unidades de medio
recuadro: x en [-K, K], y en [-1, 1]. En píxeles: X = cx + x·cw/2, Y = cy + y·ch/2.
La misma cuenta está en web/app.js (ojoParams, ojoCurva) para la vista previa del editor.
En la edición se guarda como "ojo" {activo, cantidad} (el nombre viene de la 1.12.0)."""
import math

import numpy as np

KMAX = 3.2           # con el 100 %: hasta 3,2 veces el ancho del recuadro normal (todo el ancho de un 16:9 en 9:16)
REPARTO = 0.555      # cuánto del ancho extra sale de alejar la escena (m = K^REPARTO); el resto, de comprimir los costados


def k_pedido(cantidad):
    """Ancho extra pedido (>= 1) para una cantidad 0..1."""
    a = float(np.clip(cantidad or 0.0, 0.0, 1.0))
    return 1.0 + a * (KMAX - 1.0)


def cantidad_de(edicion):
    o = (edicion or {}).get("ojo") or {}
    try:
        return float(np.clip(float(o.get("cantidad", 0.0)), 0.0, 1.0)) if o.get("activo", True) else 0.0
    except (TypeError, ValueError):
        return 0.0


def _bisec(f, valor, lo, hi):
    for _ in range(70):
        m = (lo + hi) / 2
        if f(m) < valor:
            lo = m
        else:
            hi = m
    return (lo + hi) / 2


def parametros(K):
    """(m, a, b) para un ancho extra K (ya limitado a lo que hay en la imagen): alejamiento, costados y alto."""
    K = max(1.0, float(K))
    if K <= 1.0 + 1e-6:
        return 1.0, 0.0, 0.0
    m = K ** REPARTO
    a = _bisec(lambda q: math.tan(q) / q, K / m, 1e-6, math.pi / 2 - 1e-6)
    b = _bisec(lambda q: q / math.atan(q), m, 1e-6, 60.0)
    return m, a, b


def curva(u, v, K, xp=np):
    """x, y (medio recuadro) para u, v de la salida (arrays de numpy o tensores de torch que se puedan combinar)."""
    m, a, b = parametros(K)
    if a <= 0:
        return u, v
    atan = xp.arctan if hasattr(xp, "arctan") else xp.atan
    return m * xp.tan(a * u) / a, atan(b * v) / math.atan(b)


def compresion_borde(K):
    """Cuántos píxeles de la fuente entran en uno de la salida en el costado, relativo al recuadro normal."""
    m, a, _ = parametros(K)
    return m / math.cos(a) ** 2


def alejamiento(K):
    """Lo mismo en el centro (vale a lo ancho y a lo alto)."""
    return parametros(K)[0]


def k_disponible(K, cw, W):
    """El ancho extra que de verdad entra en la imagen (no se pide más que el ancho del cuadro)."""
    return np.minimum(K, np.maximum(1.0, W / np.maximum(cw, 1.0)))


class Deformacion:
    """Para geometria.grilla: posiciones normalizadas de una grilla ow x oh de la salida."""

    def __init__(self, K, malla=None):
        self.k = float(K)
        self.malla = malla  # deformación con puntos (malla.leer), antes de la curva del gran angular

    def __call__(self, ow, oh, dev):
        import torch
        u = ((torch.arange(ow, device=dev, dtype=torch.float32) + 0.5) / ow * 2 - 1)[None].expand(oh, ow)
        v = ((torch.arange(oh, device=dev, dtype=torch.float32) + 0.5) / oh * 2 - 1)[:, None].expand(oh, ow)
        if self.malla is not None:
            from . import malla as M
            u, v = M.aplicar(u, v, self.malla)
        return curva(u, v, self.k, torch)
