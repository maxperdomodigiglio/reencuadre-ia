"""Deformación con puntos: el usuario mueve puntos sobre el resultado y la imagen los sigue, como una tela elástica.

Se define con la función F que dice adónde va cada lugar del recuadro (coordenadas normalizadas de la salida, en
[-1, 1]): F(x) = x + ajustes(x) + puntos(x). «ajustes» son cuatro controles generales (curvatura, cielo y piso,
costados, fuga) y «puntos» es una grilla n x n de corrimientos interpolada con Catmull-Rom (suave, y pasa justo por cada
punto). Para dibujar hace falta la inversa (qué lugar de la imagen cae en cada píxel): se resuelve por aproximaciones
sobre una tabla de 129 x 129 y se interpola.

Los puntos del borde solo se corren hacia afuera o a lo largo del borde: así nunca aparecen zonas sin imagen.
La misma cuenta está en web/malla.js para la vista previa. En la edición: "malla" {activo, n, puntos [[dx, dy]…] por
filas, ajustes {curva, alto, ancho, fuga}}, con los ajustes en [-1, 1]."""
import json
import math

import numpy as np

N_TABLA = 129
AJUSTES = ("curva", "alto", "ancho", "fuga")


def leer(edicion):
    """Deformación de la edición, ya validada (None si está apagada o no cambia nada)."""
    m = (edicion or {}).get("malla") or {}
    if not isinstance(m, dict) or not m.get("activo"):
        return None

    def num(v):
        try:
            v = float(v)
            return v if math.isfinite(v) else 0.0
        except (TypeError, ValueError):
            return 0.0

    aj = m.get("ajustes") or {}
    aj = {k: float(np.clip(num(aj.get(k)), -1, 1)) for k in AJUSTES}
    try:
        n = int(np.clip(int(m.get("n", 5)), 3, 9))
    except (TypeError, ValueError):
        n = 5
    p = m.get("puntos") or []
    d = np.zeros((n * n, 2))
    if len(p) == n * n:
        d = np.array([[num(q[0]), num(q[1])] if isinstance(q, (list, tuple)) and len(q) == 2 else [0.0, 0.0] for q in p])
    d = np.clip(d, -0.9, 0.9).reshape(n, n, 2)
    d[:, 0, 0] = np.minimum(d[:, 0, 0], 0)
    d[:, -1, 0] = np.maximum(d[:, -1, 0], 0)
    d[0, :, 1] = np.minimum(d[0, :, 1], 0)
    d[-1, :, 1] = np.maximum(d[-1, :, 1], 0)
    if np.abs(d).max() < 1e-5 and max(abs(v) for v in aj.values()) < 1e-4:
        return None
    return {"n": n, "d": d, "ajustes": aj}


def _pesos(t):
    return (-0.5 * t + t * t - 0.5 * t ** 3, 1 - 2.5 * t * t + 1.5 * t ** 3, 0.5 * t + 2 * t * t - 1.5 * t ** 3,
            -0.5 * t * t + 0.5 * t ** 3)


def corrimiento(x, y, m):
    """ajustes(x) + puntos(x): cuánto se corre cada lugar."""
    a = m["ajustes"]
    dx, dy = np.zeros_like(x), np.zeros_like(y)
    c = 0.3 * a["curva"]
    if c > 0:
        dx, dy = dx + c * x * (1 - y * y), dy + c * y * (1 - x * x)
    elif c < 0:
        dx, dy = dx - c * x * y * y, dy - c * y * x * x
    dy = dy + 0.38 * a["alto"] * y * (1 - y * y)
    dx = dx + 0.38 * a["ancho"] * x * (1 - x * x)
    f = 0.5 * a["fuga"]
    dx = dx + abs(f) * x * (1 + (1 if f >= 0 else -1) * y) / 2
    n, d = m["n"], m["d"]
    if np.abs(d).max() > 1e-6:
        px, py = (x + 1) / 2 * (n - 1), (y + 1) / 2 * (n - 1)
        ix, iy = np.clip(np.floor(px), 0, n - 2).astype(int), np.clip(np.floor(py), 0, n - 2).astype(int)
        wx, wy = _pesos(px - ix), _pesos(py - iy)
        for j in range(4):
            for i in range(4):
                q = d[np.clip(iy + j - 1, 0, n - 1), np.clip(ix + i - 1, 0, n - 1)]
                w = wx[i] * wy[j]
                dx, dy = dx + w * q[..., 0], dy + w * q[..., 1]
    return dx, dy


def inversa(u, v, m, vueltas=90):
    """Lugar de la imagen (x, y en [-1, 1]) que termina en (u, v)."""
    x, y = u.copy(), v.copy()
    for _ in range(vueltas):
        dx, dy = corrimiento(x, y, m)
        x = np.clip(x + 0.5 * (u - x - dx), -1, 1)
        y = np.clip(y + 0.5 * (v - y - dy), -1, 1)
    return x, y


_CACHE = {}


def tabla(m):
    """(tabla 2 x N x N de la inversa, densidad horizontal, densidad vertical): la densidad es cuánta imagen se junta, como
    mucho, en un mismo lugar de la salida (1 = nada); sirve para muestrear lo suficiente al renderizar."""
    clave = json.dumps([m["n"], np.round(m["d"], 5).tolist(), m["ajustes"]], sort_keys=True)
    if clave not in _CACHE:
        e = np.linspace(-1, 1, N_TABLA)
        v, u = np.meshgrid(e, e, indexing="ij")
        x, y = inversa(u, v, m)
        paso = e[1] - e[0]
        gx = np.hypot(np.diff(x, axis=1), np.diff(y, axis=1)) / paso
        gy = np.hypot(np.diff(x, axis=0), np.diff(y, axis=0)) / paso
        _CACHE.clear()
        _CACHE[clave] = (np.stack([x, y]).astype(np.float32), float(max(1.0, np.percentile(gx, 98))),
                         float(max(1.0, np.percentile(gy, 98))))
    return _CACHE[clave]


def aplicar(u, v, m):
    """Inversa para una grilla densa de torch (u, v de la salida) interpolando la tabla."""
    import torch
    import torch.nn.functional as F
    t = torch.tensor(tabla(m)[0], device=u.device, dtype=torch.float32)[None]
    g = torch.stack([u, v], -1)[None]
    r = F.grid_sample(t, g, mode="bilinear", padding_mode="border", align_corners=True)[0]
    return r[0].clamp(-1, 1), r[1].clamp(-1, 1)
