"""Trayectoria del recuadro (reencuadre) por toma.

Modos por toma:
  auto    elige solo al sujeto principal (prioriza a quien va en tabla/bici, grande y centrado)
  sujeto  sigue al sujeto elegido (aunque se vea chico)
  centro  recuadro fijo al centro
  fijo    recuadro fijo donde lo pongas (posición y zoom)
Además:
  cambios  [{t, sujeto}]  desde el segundo t sigue a ese sujeto (sujeto None = volver a automático)
  anclas   [{t, cx, cy}]  corrección manual del centro del recuadro en ese momento (0..1)
  perspectiva {activo, intensidad, fov}  el recuadro se toma del cuadro des-estirado a lo ancho (ver geometria)
"""
import math

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, median_filter

ASPECTOS = {"9:16": 9 / 16, "4:5": 4 / 5, "1:1": 1.0, "16:9": 16 / 9}
TABLAS = (36, 37, 31, 30, 1, 3)        # skate, surf, snowboard, esquís, bici, moto
NO_SUJETO_AUTO = (36, 37, 31, 30, 2, 5, 7, 8, 32)
DEF_TOMA = {"modo": "auto", "sujeto": None, "zoom_max": 1.3, "altura": 0.55, "suavidad": 1.0, "tam": 0.38,
            "fijo": {"cx": 0.5, "cy": 0.5, "zoom": 1.0}}


def base_crop(W, H, asp):
    if W / H >= asp:
        return H * asp, float(H)
    return float(W), W / asp


def tramos_muestras(cortes, paso, ns):
    out = []
    for A, B in zip(cortes[:-1], cortes[1:]):
        ka, kb = -(-A // paso), min(ns, -(-B // paso))
        out.append((ka, max(ka + 1, kb) if ka < ns else ka))
    return out


def _candidatos(dets, W, H):
    tablas = [d for d in dets if d[1] in TABLAS]
    cands = []
    for gid, c, p, x1, y1, x2, y2 in dets:
        w, h = x2 - x1, y2 - y1
        if h < 12 or w < 4:
            continue
        bx1, by1, bx2, by2 = x1, y1, x2, y2
        tabla = 0.0
        if c == 0:
            for t in tablas:
                ux, uy = (t[3] + t[5]) / 2, (t[4] + t[6]) / 2
                if (x1 - 0.6 * w) <= ux <= (x2 + 0.6 * w) and (y1 + 0.35 * h) <= uy <= (y2 + 0.6 * h):
                    tabla = max(tabla, t[2])
                    bx1, by1, bx2, by2 = min(bx1, t[3]), min(by1, t[4]), max(bx2, t[5]), max(by2, t[6])
        area = (w * h) / (W * H)
        cx = (x1 + x2) / 2
        cent = 1.0 - min(abs(cx - W / 2) / (W / 2), 1.0)
        af = float(np.clip((h / max(w, 1) - 1.15) / 0.6, 0, 1)) * 0.55 + 0.45
        if tabla > 0 or c != 0:
            af = 1.0
        score = p * af * (0.5 + 1.4 * tabla + 2.5 * math.sqrt(area) + 2.2 * cent ** 1.5)
        if c != 0:
            score *= 0.5
        cands.append({"gid": gid, "cls": c, "cx": cx, "cy": (by1 + by2) / 2, "x1": bx1, "x2": bx2, "y1": by1, "y2": by2,
                      "h": by2 - by1, "score": score, "tabla": tabla})
    return cands


def _viterbi(frames, nada=0.30):
    W = 1.0
    states = [[None] + f for f in frames]
    n = len(states)
    if n == 0:
        return []
    best = [np.zeros(len(s)) for s in states]
    back = [np.zeros(len(s), int) for s in states]
    sc = lambda s: nada if s is None else s["score"]
    best[0][:] = [sc(s) for s in states[0]]
    for t in range(1, n):
        prev = states[t - 1]
        for j, s in enumerate(states[t]):
            costs = np.empty(len(prev))
            for k, q in enumerate(prev):
                if s is None and q is None:
                    c = 0.0
                elif s is None or q is None:
                    c = 0.35
                else:
                    jump = abs(s["cx"] - q["cx"]) * W
                    c = 1.8 * jump + (0.0 if s["gid"] == q["gid"] else 0.6 + 2.0 * jump)
                costs[k] = best[t - 1][k] - c
            k = int(np.argmax(costs))
            best[t][j] = costs[k] + sc(s)
            back[t][j] = k
    j = int(np.argmax(best[-1]))
    path = [None] * n
    for t in range(n - 1, -1, -1):
        path[t] = states[t][j]
        j = back[t][j]
    return path


def _fill(vals, valid, default):
    idx = np.where(valid)[0]
    if len(idx) == 0:
        return np.full(len(vals), float(default))
    return np.interp(np.arange(len(vals)), idx, np.asarray(vals, float)[idx])


def _smooth(x, sig):
    return gaussian_filter1d(x, sig, mode="nearest") if len(x) > 2 and sig > 0 else x


def calcular(inf, ana, muestras, edicion, cache=None, geo=None):
    """inf: tamaño del espacio donde se analizó (el corregido si hubo corrección). geo: Geometria para evitar bordes."""
    from .geometria import geo_perspectiva
    lente_conocido = geo is not None and geo.lente is not None
    geo, persp = geo_perspectiva(geo, inf, edicion)
    W, H = float(inf["ancho"]), float(inf["alto"])
    fps = inf["fps"]
    paso = ana["paso"]
    ns = len(muestras)
    asp = ASPECTOS.get(edicion.get("aspecto", "9:16"), 9 / 16)
    bw, bh = base_crop(W, H, asp)
    sps = fps / paso  # muestras por segundo
    tomas_cfg = edicion.get("tomas", {})
    cambios = sorted(edicion.get("cambios", []), key=lambda c: c["t"])
    anclas = edicion.get("anclas", [])
    CX = np.full(ns, W / 2)
    CY = np.full(ns, H / 2)
    CW = np.full(ns, bw)
    SEL = np.full(ns, -1, np.int64)
    for si, (ka, kb) in enumerate(tramos_muestras(ana["cortes"], paso, ns)):
        if ka >= ns:
            continue
        n = kb - ka
        cfg = dict(DEF_TOMA)
        cfg.update(tomas_cfg.get(str(si), {}))
        tk = np.arange(ka, kb) * paso / fps
        t0, t1 = ana["cortes"][si] / fps, ana["cortes"][si + 1] / fps
        suav = float(cfg.get("suavidad", 1.0))
        zmax = max(1.0, float(cfg.get("zoom_max", 1.3)))
        alt = float(cfg.get("altura", 0.55))
        tam = float(cfg.get("tam", 0.38))
        modo = cfg.get("modo", "auto")
        if modo in ("fijo", "centro"):
            fj = cfg.get("fijo") or {}
            if modo == "fijo":
                cx = np.full(n, float(fj.get("cx", 0.5)) * W)
                cy = np.full(n, float(fj.get("cy", 0.5)) * H)
                z = np.full(n, max(1.0, float(fj.get("zoom", 1.0))))
            else:
                cx, cy, z = np.full(n, W / 2), np.full(n, H / 2), np.ones(n)
            sel = [None] * n
        else:
            frames = [_candidatos(muestras[k], W, H) for k in range(ka, kb)]
            # prior por pista: las que duran y están centradas suelen ser el sujeto
            tst = {}
            for f in frames:
                for c in f:
                    s = tst.setdefault(c["gid"], [0, 0.0])
                    s[0] += 1
                    s[1] += 1.0 - min(abs(c["cx"] - W / 2) / (W / 2), 1.0)
            for f in frames:
                for c in f:
                    cnt, cs = tst[c["gid"]]
                    c["score"] += 0.8 * (cnt / n) * (cs / cnt)
            auto_frames = [[c for c in f if c["cls"] not in NO_SUJETO_AUTO] for f in frames]
            key = ("auto", si, ka, kb)
            if cache is not None and key in cache:
                gids = cache[key]
            else:
                vit = _viterbi([[dict(c, cx=c["cx"] / W) for c in f] for f in auto_frames])
                # un sujeto chico (un perro, alguien lejos) también vale si se lo ve buena parte de la toma
                largo = max(0.15 * n, 1.0 * sps)
                gids = [s["gid"] if (s is not None and (s["h"] >= 0.088 * H or s["tabla"] > 0 or
                                                        (s["h"] >= 0.025 * H and tst[s["gid"]][0] >= largo))) else None
                        for s in vit]
                if cache is not None:
                    cache[key] = gids
            sel_auto = [next((c for c in auto_frames[i] if c["gid"] == g), None) if g is not None else None
                        for i, g in enumerate(gids)]
            # sujeto forzado por la toma o por cambios dentro de la toma
            base = cfg.get("sujeto") if modo == "sujeto" else None
            cs = [c for c in cambios if t0 - 1e-6 <= c["t"] < t1]
            sel, forz = [], np.zeros(n, bool)
            for i in range(n):
                g = base
                for c in cs:
                    if c["t"] <= tk[i] + 1e-6:
                        g = c.get("sujeto")
                if g is None:
                    sel.append(sel_auto[i])
                else:
                    forz[i] = True
                    sel.append(next((c for c in frames[i] if c["gid"] == int(g)), None))
            valid = np.array([s is not None for s in sel])
            if valid.mean() < 0.25 and not forz.any():
                # sin sujeto claro (tomas aéreas): centrado con un acercamiento lento
                cx, cy = np.full(n, W / 2), np.full(n, H / 2)
                prog = (tk - tk[0]) / max(tk[-1] - tk[0], 1e-6)
                z = 1.0 + min(0.12, zmax - 1.0) * (0.5 - 0.5 * np.cos(np.pi * prog))
            else:
                lv = valid.copy()
                xs = np.array([s["cx"] if s else W / 2 for s in sel])
                ys = np.array([s["cy"] if s else H / 2 for s in sel])
                hs = np.array([s["h"] if s else bh * 0.55 for s in sel])
                gap = int(1.2 * sps)
                i = 0
                while i < n:
                    if not valid[i]:
                        j = i
                        while j < n and not valid[j]:
                            j += 1
                        if j - i > gap and not forz[i:j].any():
                            m0 = i + (gap // 2 if i > 0 else 0)
                            m1 = j - (gap // 2 if j < n else 0)
                            lv[m0:m1] = True
                        i = j
                    else:
                        i += 1
                sx = median_filter(_fill(xs, lv, W / 2), 5, mode="nearest")
                sy = median_filter(_fill(ys, lv, H / 2), 5, mode="nearest")
                sh = median_filter(_fill(hs, lv, bh * 0.55), 9, mode="nearest")
                z = np.clip(tam * bh / np.maximum(sh, 1), 1.0, zmax)
                z = _smooth(median_filter(z, 15, mode="nearest"), 0.9 * sps * suav)
                cx = _smooth(sx, 0.22 * sps * suav)
                cy = _smooth(sy, 0.35 * sps * suav)
                for _ in range(3):
                    cw = bw / z
                    need = np.zeros(n)
                    for i, s in enumerate(sel):
                        if s is None:
                            continue
                        m = 0.10 * cw[i]
                        lo = s["x2"] + m - cw[i] / 2
                        hi = s["x1"] - m + cw[i] / 2
                        if lo > hi:
                            need[i] = (s["x1"] + s["x2"]) / 2 - cx[i]
                        elif cx[i] < lo:
                            need[i] = lo - cx[i]
                        elif cx[i] > hi:
                            need[i] = hi - cx[i]
                    if np.abs(need).max() < 1:
                        break
                    corr = gaussian_filter1d(need, max(0.5, 0.08 * sps), mode="nearest")
                    corr = np.where(np.abs(need) > np.abs(corr), need, corr)
                    cx = _smooth(cx + corr, max(0.5, 0.06 * sps))
                cy = cy - (alt - 0.5) * (bh / z)
        # anclas manuales (centro del recuadro) con una ventana suave de ~0.4 s
        an = [a for a in anclas if t0 - 1e-6 <= a["t"] < t1]
        if an:
            wsum = np.zeros(n)
            ax = np.zeros(n)
            ay = np.zeros(n)
            for a in an:
                wgt = np.exp(-0.5 * ((tk - a["t"]) / 0.4) ** 2)
                wsum += wgt
                ax += wgt * float(a["cx"]) * W
                ay += wgt * float(a["cy"]) * H
            k = np.clip(wsum, 0, 1)
            with np.errstate(invalid="ignore", divide="ignore"):
                mx = np.where(wsum > 0, ax / np.maximum(wsum, 1e-9), cx)
                my = np.where(wsum > 0, ay / np.maximum(wsum, 1e-9), cy)
            cx = cx * (1 - k) + mx * k
            cy = cy * (1 - k) + my * k
        cw = bw / z
        ch = bh / z
        CX[ka:kb] = np.clip(cx, cw / 2, W - cw / 2)
        CY[ka:kb] = np.clip(cy, ch / 2, H - ch / 2)
        CW[ka:kb] = cw
        SEL[ka:kb] = [s["gid"] if s is not None else -1 for s in sel]
    if geo is not None and (getattr(geo, "puede_bordes", False) or persp > 0) and ns:
        # zoom extra donde el recuadro vería bordes negros (corrección/estabilización), suave dentro de cada toma
        taus = np.arange(ns) * paso / fps
        z = geo.zoom_recuadros(taus, CX, CY, CW, CW / asp, persp=persp)
        for ka, kb in tramos_muestras(ana["cortes"], paso, ns):
            if ka >= ns or kb <= ka:
                continue
            zz = z[ka:kb]
            win = max(1, int(0.6 * sps)) | 1
            zs = gaussian_filter1d(maximum_filter1d(zz, win, mode="nearest"), win / 3.0, mode="nearest")
            z[ka:kb] = np.maximum(zs, zz)
        CW = CW / z
        CX = np.clip(CX, CW / 2, W - CW / 2)
        CY = np.clip(CY, CW / asp / 2, H - CW / asp / 2)
    return {"cx": CX, "cy": CY, "cw": CW, "sel": SEL, "asp": asp, "paso": paso, "persp": persp, "lente": lente_conocido,
            "vista_persp": geo.vista_perspectiva(persp) if (geo is not None and persp > 0) else None}


def para_cliente(inf, tray):
    W, H = float(inf["ancho"]), float(inf["alto"])
    return {"paso": tray["paso"], "asp": tray["asp"],
            "cx": np.round(tray["cx"] / W, 5).tolist(), "cy": np.round(tray["cy"] / H, 5).tolist(),
            "cw": np.round(tray["cw"] / W, 5).tolist(), "sel": tray["sel"].tolist(), "persp": tray.get("vista_persp"),
            "lente": bool(tray.get("lente"))}


class Evaluador:
    """Recuadro (cx, cy, cw, ch) en píxeles de la fuente para un cuadro fraccional s, sin mezclar tomas."""

    def __init__(self, tray, cortes, ns):
        self.t = tray
        self.paso = tray["paso"]
        self.cortes = np.array(cortes)
        self.tr = tramos_muestras(cortes, self.paso, ns)
        self.asp = tray["asp"]

    def __call__(self, s):
        si = int(np.clip(np.searchsorted(self.cortes, np.floor(s + 1e-6), side="right") - 1, 0, len(self.tr) - 1))
        ka, kb = self.tr[si]
        p = float(np.clip(s / self.paso, ka, kb - 1))
        i0 = int(math.floor(p))
        i1 = min(i0 + 1, kb - 1)
        f = p - i0
        cx = self.t["cx"][i0] * (1 - f) + self.t["cx"][i1] * f
        cy = self.t["cy"][i0] * (1 - f) + self.t["cy"][i1] * f
        cw = self.t["cw"][i0] * (1 - f) + self.t["cw"][i1] * f
        return cx, cy, cw, cw / self.asp
