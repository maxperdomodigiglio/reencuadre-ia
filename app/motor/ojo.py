"""Ojo de pez vertical: meter más ancho del cuadro en una salida angosta (9:16 desde 16:9 o 4:3).

El centro del recuadro queda en su escala natural y los costados se comprimen cada vez más hacia el borde, con la
curva de un lente equidistante (la posición en la salida es proporcional al ángulo: x_fuente ∝ tan(α·u)). Así entra
hasta KMAX veces el ancho del recuadro normal. Para que se vea como un ojo de pez y no como un estirado plano, las
líneas también se curvan un poco: las horizontales se arquean (el centro del cuadro se acerca un poco en vertical) y
las verticales de los costados se abomban. Nunca se pide imagen fuera del alto del recuadro: no aparecen bordes
negros arriba ni abajo.

Coordenadas normalizadas de la salida: u, v ∈ [-1, 1] (centro del recuadro = 0). Devuelve x, y en unidades de medio
recuadro: x ∈ [-K, K], y ∈ [-1, 1]. En píxeles: X = cx + x·cw/2, Y = cy + y·ch/2.
La misma cuenta está en web/app.js (mallaOjo) para la vista previa del editor."""
import math

import numpy as np

KMAX = 2.0           # con el 100 %: hasta el doble de ancho que el recuadro normal
ARCO_H = 0.10        # cuánto se arquean las horizontales con el 100 %
ARCO_V = 0.06        # cuánto se abomban las verticales de los costados con el 100 %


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


def parametros(K):
    """(s0, alfa, c, d) para un ancho extra K (ya limitado a lo que hay en la imagen)."""
    K = max(1.0, float(K))
    b = min(1.0, (K - 1.0) / (KMAX - 1.0))
    c = ARCO_H * b
    d = ARCO_V * b
    s0 = (1.0 - c) / (1.0 - d)  # pendiente en el centro: escala igual en x y en y (nada se deforma en el medio)
    r = K / s0  # tan(alfa)/alfa = r
    if r <= 1.0 + 1e-6:
        return s0, 0.0, c, d
    lo, hi = 1e-6, math.pi / 2 - 1e-6
    for _ in range(60):
        m = (lo + hi) / 2
        if math.tan(m) / m < r:
            lo = m
        else:
            hi = m
    return s0, (lo + hi) / 2, c, d


def curva(u, v, K, xp=np):
    """x, y (medio recuadro) para u, v de la salida (arrays de numpy o tensores de torch que se puedan combinar)."""
    s0, al, c, d = parametros(K)
    if al > 0:
        g = s0 * xp.tan(al * u) / al
    else:
        g = s0 * u
    x = g * (1.0 - d * (1.0 - v * v))
    y = v * (1.0 - c * (1.0 - u * u))
    return x, y


def compresion_borde(K):
    """Cuántos píxeles de la fuente entran en uno de la salida en el borde, relativo al centro (para muestrear)."""
    s0, al, c, d = parametros(K)
    if al <= 0:
        return 1.0
    return (s0 / math.cos(al) ** 2) / s0


def k_disponible(K, cw, W):
    """El ancho extra que de verdad entra en la imagen (no se pide más que el ancho del cuadro)."""
    return np.minimum(K, np.maximum(1.0, W / np.maximum(cw, 1.0)))


class Deformacion:
    """Para geometria.grilla: posiciones normalizadas de una grilla ow x oh de la salida."""

    def __init__(self, K):
        self.k = float(K)

    def __call__(self, ow, oh, dev):
        import torch
        u = ((torch.arange(ow, device=dev, dtype=torch.float32) + 0.5) / ow * 2 - 1)[None].expand(oh, ow)
        v = ((torch.arange(oh, device=dev, dtype=torch.float32) + 0.5) / oh * 2 - 1)[:, None].expand(oh, ow)
        return curva(u, v, self.k, torch)
