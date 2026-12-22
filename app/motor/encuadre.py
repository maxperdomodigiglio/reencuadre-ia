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
from scipy import sparse
from scipy.ndimage import gaussian_filter1d, maximum_filter1d, median_filter
from scipy.sparse.linalg import spsolve

ASPECTOS = {"9:16": 9 / 16, "4:5": 4 / 5, "1:1": 1.0, "16:9": 16 / 9}
TABLAS = (36, 37, 31, 30, 1, 3)        # skate, surf, snowboard, esquís, bici, moto
NO_SUJETO_AUTO = (36, 37, 31, 30, 2, 5, 7, 8, 32)
DEF_TOMA = {"modo": "auto", "sujeto": None, "zoom_max": 1.3, "altura": 0.55, "suavidad": 1.0, "tam": 0.38, "aire": 0.6,
            "fijo": {"cx": 0.5, "cy": 0.5, "zoom": 1.0}}
AIRE_MAX = 0.18     # con «aire» al 100 %, el centro del recuadro se adelanta hasta 18 % de su ancho
AIRE_VEL = 3.0      # sensibilidad: a un tercio de recuadro por segundo ya deja ~75 % del aire máximo


def aire_adelante(tx, valid, cw, sps, aire):
    """Cuánto adelantar el centro del recuadro (px) en el sentido en que va el sujeto, para dejarle aire adelante
    (como haría un camarógrafo). La velocidad sale del recorrido del sujeto suavizado (~0,4 s, viendo toda la toma,
    sin retraso); donde no se lo ve o está quieto, no se adelanta. El signo es el del movimiento: si va a la derecha,
    el recuadro se corre a la derecha y el sujeto queda a la izquierda, con espacio hacia donde va."""
    n = len(tx)
    if aire <= 0 or n < 3:
        return np.zeros(n)
    v = np.gradient(_smooth(np.asarray(tx, float), 0.4 * sps)) * sps  # px/s
    v = np.where(valid, v, 0.0)
    off = aire * AIRE_MAX * cw * np.tanh(AIRE_VEL * v / np.maximum(cw, 1.0))
    return _smooth(off, 0.25 * sps)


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


# Al perder al sujeto, el detector suele ver por un instante "personas nuevas" (la misma persona con otro número
# después de un giro, un reflejo, alguien lejos). Seguirlas provoca saltos: el recuadro cruza la imagen para
# encontrar a alguien que desaparece enseguida. Y aunque el cambio de sujeto sea real, ir a buscarlo tiene que ser
# un paneo, no un tirón.
MIN_PISTA = 0.6       # s: en automático no se sigue a alguien que se ve menos que esto en toda la toma
MAX_DESVIO = 2.5      # s: si se pasa a otro y enseguida se vuelve al primero, ese desvío no se sigue
VEL_REENCUADRE = 1.3  # anchos de recuadro por segundo: lo más rápido que va a buscar a un sujeto nuevo o que reaparece


def _limpiar_seleccion(gids, frames, sps, lejos):
    """Selección automática (un gid o None por muestra) sin pistas fugaces ni desvíos cortos LEJOS del sujeto: esos
    son los que hacían cruzar la imagen al recuadro. Si están cerca (la misma persona con otro número, dos
    detecciones que se alternan sobre ella) se dejan, porque no mueven el recuadro."""
    g = list(gids)
    n = len(g)
    cuenta = {}
    for x in g:
        if x is not None:
            cuenta[x] = cuenta.get(x, 0) + 1

    def pos(i):
        return next((c["cx"] for c in frames[i] if c["gid"] == g[i]), None)

    for _ in range(6):
        tramos = []  # [gid, desde, hasta) de cada racha con sujeto
        i = 0
        while i < n:
            j = i
            while j < n and g[j] == g[i]:
                j += 1
            if g[i] is not None:
                tramos.append((g[i], i, j))
            i = j
        cambio = False
        for k, (gid, a, b) in enumerate(tramos):
            ant = tramos[k - 1] if k > 0 else None
            sig = tramos[k + 1] if k + 1 < len(tramos) else None
            fugaz = cuenta[gid] < MIN_PISTA * sps
            desvio = (ant is not None and sig is not None and ant[0] == sig[0] != gid and (b - a) < MAX_DESVIO * sps)
            if not (fugaz or desvio):
                continue
            pa, pb = pos(a), pos(b - 1)
            d = []
            if ant is not None and pa is not None and pos(ant[2] - 1) is not None:
                d.append(abs(pa - pos(ant[2] - 1)))
            if sig is not None and pb is not None and pos(sig[1]) is not None:
                d.append(abs(pb - pos(sig[1])))
            if d and min(d) > lejos:
                for t in range(a, b):
                    g[t] = None
                cambio = True
                break
        if not cambio:
            break
    return g


def _reencuadres(sel, valid, tx, cw, sps, corto=1.2):
    """Donde el recuadro tiene que ir a buscar a un sujeto (otro sujeto, o el mismo que reaparece lejos después de
    perderlo), un paneo de velocidad limitada desde donde estaba la cámara hasta el sujeto en movimiento. Devuelve el
    objetivo corregido y las muestras "en paneo", donde no se exige todavía que el sujeto esté adentro del recuadro."""
    tx = np.asarray(tx, float).copy()
    n = len(tx)
    paneo = np.zeros(n, bool)
    ult = None  # (índice, gid) de la última muestra con sujeto
    for j in range(n):
        if not valid[j]:
            continue
        gid = sel[j]["gid"]
        if ult is not None:
            i, gi = ult
            nuevo = gi != gid or (j - i) > corto * sps
            if nuevo:
                a = tx[j - 1]          # donde está el objetivo justo antes (con el hueco ya resuelto)
                dist = abs(tx[j] - a)
                d = int(math.ceil(dist / max(VEL_REENCUADRE * cw[j], 1.0) * sps))
                if dist > 0.15 * cw[j] and d > 1:
                    for k in range(j, min(n, j + d)):
                        al = (k - j + 1) / (d + 1)
                        tx[k] = a * (1 - al) + tx[k] * al
                        paneo[k] = True
        ult = (j, gid)
    return tx, paneo


def _sucesor(cands, ult, hueco, W, max_hueco=3.0):
    """El sujeto elegido desapareció hace `hueco` segundos (el detector suele perderlo y darle otro número al
    reencontrarlo): el candidato de la misma clase y tamaño parecido más cercano a donde se lo vio por última vez,
    o None si no hay ninguno lo bastante cerca."""
    if hueco > max_hueco:
        return None
    w = max(ult["x2"] - ult["x1"], 1.0)
    radio = max(0.6 * w, 0.04 * W) + 0.12 * W * hueco
    mejor, dmin = None, radio
    for c in cands:
        if c["cls"] != ult["cls"]:
            continue
        r = c["h"] / max(ult["h"], 1.0)
        if not (0.5 <= r <= 2.0):
            continue
        d = math.hypot(c["cx"] - ult["cx"], c["cy"] - ult["cy"])
        if d < dmin:
            mejor, dmin = c, d
    return mejor


def _fill(vals, valid, default):
    idx = np.where(valid)[0]
    if len(idx) == 0:
        return np.full(len(vals), float(default))
    return np.interp(np.arange(len(vals)), idx, np.asarray(vals, float)[idx])


def _smooth(x, sig):
    return gaussian_filter1d(x, sig, mode="nearest") if len(x) > 2 and sig > 0 else x


def _camara(x, w, dt, tau):
    """Recorrido suave de cámara, como lo haría un camarógrafo: el c que minimiza
        sum w_i (c_i - x_i)^2 dt  +  (tau/2)^2 sum (c')^2 dt  +  tau^4 sum (c'')^2 dt
    Sigue al objetivo x donde pesa (w), sin tirones (penaliza la aceleración) y, donde no hay objetivo (w ~ 0),
    pasa de un lado al otro con la curva más suave posible. Mira toda la toma a la vez: si el sujeto va a salir del
    cuadro, el movimiento empieza antes, sin correcciones de golpe. tau: segundos (más = más suave)."""
    n = len(x)
    if n < 3:
        return np.asarray(x, float).copy()
    tau = max(0.02, float(tau))
    w = np.maximum(np.asarray(w, float), 1e-4)
    d1 = sparse.diags([-np.ones(n - 1), np.ones(n - 1)], [0, 1], shape=(n - 1, n))
    d2 = sparse.diags([np.ones(n - 2), -2 * np.ones(n - 2), np.ones(n - 2)], [0, 1, 2], shape=(n - 2, n))
    a = sparse.diags(w * dt) + ((tau / 2) ** 2 / dt) * (d1.T @ d1) + (tau ** 4 / dt ** 3) * (d2.T @ d2)
    return spsolve(a.tocsc(), w * dt * np.asarray(x, float))


def _camara_en_rango(x, w, dt, tau, lo, hi, iters=6):
    """_camara sin pasarse de [lo, hi] (el borde de la imagen, el zoom mínimo): en vez de frenar de golpe contra el
    límite, donde se pasaría lo fija ahí y vuelve a resolver, así llega desacelerando."""
    lo = np.broadcast_to(np.asarray(lo, float), np.shape(x))
    hi = np.maximum(np.broadcast_to(np.asarray(hi, float), np.shape(x)), lo)
    ox = np.clip(np.asarray(x, float), lo, hi)
    pw = np.asarray(w, float).copy()
    c = _camara(ox, pw, dt, tau)
    for _ in range(iters):
        malo = (c < lo - 0.5) | (c > hi + 0.5)
        if not malo.any():
            break
        ox = np.where(c < lo, lo, np.where(c > hi, hi, ox))
        pw = np.where(malo, np.minimum(pw * 4, 400.0), pw)
        c = _camara(ox, pw, dt, tau)
    return np.clip(c, lo, hi)


def _objetivo_huecos(vals, valid, sps, mover=0.8, corto=1.2, vel=None):
    """Completa donde no hay sujeto. Huecos cortos (detección que parpadea): de un lado al otro en línea recta.
    Huecos largos (el sujeto salió de cuadro y volvió): se queda donde lo perdió y recién al final va hacia donde
    vuelve a aparecer (en `mover` segundos, o más si es lejos: a `vel` px/s como mucho, sin pasar del hueco). Antes
    del primer dato y después del último, se queda quieto."""
    vals = np.asarray(vals, float)
    n = len(vals)
    idx = np.where(valid)[0]
    if len(idx) == 0:
        return None
    out = np.interp(np.arange(n), idx, vals[idx])
    m = max(1, int(round(mover * sps)))
    i = 0
    while i < n:
        if valid[i]:
            i += 1
            continue
        j = i
        while j < n and not valid[j]:
            j += 1
        if i > 0 and j < n and (j - i) > corto * sps:
            a, b = vals[i - 1], vals[j]
            mm = m if not vel else max(m, int(math.ceil(abs(b - a) / vel * sps)))
            k0 = max(i, j - mm)
            out[i:k0] = a
            out[k0:j] = a + (b - a) * (np.arange(k0, j) - k0 + 1) / (j - k0 + 1)
        i = j
    return out


def calcular(inf, ana, muestras, edicion, cache=None, geo=None):
    """inf: tamaño del espacio donde se analizó (el corregido si hubo corrección). geo: Geometria para evitar bordes."""
    from .geometria import geo_perspectiva
    from . import ojo
    lente_conocido = geo is not None and geo.lente is not None
    geo, persp = geo_perspectiva(geo, inf, edicion)
    W, H = float(inf["ancho"]), float(inf["alto"])
    fps = inf["fps"]
    paso = ana["paso"]
    ns = len(muestras)
    asp = ASPECTOS.get(edicion.get("aspecto", "9:16"), 9 / 16)
    bw, bh = base_crop(W, H, asp)
    # gran angular vertical: la salida muestra hasta K veces el ancho del recuadro (los costados comprimidos), así que
    # el recuadro ancho es el que tiene que quedar dentro de la imagen
    k_ojo = ojo.k_pedido(ojo.cantidad_de(edicion)) if asp < W / H - 1e-3 else 1.0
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
        aire = min(1.0, max(0.0, float(cfg.get("aire", DEF_TOMA["aire"]))))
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
            gids = _limpiar_seleccion(gids, auto_frames, sps, 0.35 * bw)
            sel_auto = [next((c for c in auto_frames[i] if c["gid"] == g), None) if g is not None else None
                        for i, g in enumerate(gids)]
            # sujeto forzado por la toma o por cambios dentro de la toma. Un sujeto que ya no existe (el análisis se
            # rehízo y los números cambiaron) no se fuerza: ese cambio se ignora y sigue lo que había antes
            presentes = {c["gid"] for f in frames for c in f}
            base = cfg.get("sujeto") if modo == "sujeto" else None
            if base is not None and int(base) not in presentes:
                base = None
            cs = [c for c in cambios if t0 - 1e-6 <= c["t"] < t1 and
                  (c.get("sujeto") is None or int(c["sujeto"]) in presentes)]
            sel, forz = [], np.zeros(n, bool)
            sigo, ult, ult_i = None, None, 0  # el elegido y a quién se sigue ahora (si el detector le cambió el número)
            for i in range(n):
                g = base
                for c in cs:
                    if c["t"] <= tk[i] + 1e-6:
                        g = c.get("sujeto")
                if g is None:
                    sel.append(sel_auto[i])
                    sigo, ult = None, None
                    continue
                forz[i] = True
                g = int(g)
                if sigo is None or sigo[0] != g:
                    sigo, ult = [g, g], None
                c = next((c for c in frames[i] if c["gid"] == g), None)
                if c is None and sigo[1] != g:
                    c = next((c for c in frames[i] if c["gid"] == sigo[1]), None)
                if c is None and ult is not None:
                    c = _sucesor(frames[i], ult, (i - ult_i) / sps, W)
                if c is not None:
                    sigo[1], ult, ult_i = c["gid"], c, i
                sel.append(c)
            valid = np.array([s is not None for s in sel])
            if valid.mean() < 0.25 and not forz.any():
                # sin sujeto claro (tomas aéreas): centrado con un acercamiento lento
                cx, cy = np.full(n, W / 2), np.full(n, H / 2)
                prog = (tk - tk[0]) / max(tk[-1] - tk[0], 1e-6)
                z = 1.0 + min(0.12, zmax - 1.0) * (0.5 - 0.5 * np.cos(np.pi * prog))
            else:
                xs = np.array([s["cx"] if s else 0.0 for s in sel])
                ys = np.array([s["cy"] if s else 0.0 for s in sel])
                hs = np.array([s["h"] if s else 0.0 for s in sel])
                # caja cortada por el borde de la imagen (el sujeto entrando o saliendo): su centro no es confiable
                borde = np.array([bool(s) and (s["x1"] <= 0.01 * W or s["x2"] >= 0.99 * W) for s in sel])
                tx = median_filter(_objetivo_huecos(xs, valid, sps, vel=VEL_REENCUADRE * bw), 5, mode="nearest")
                ty = median_filter(_objetivo_huecos(ys, valid, sps), 5, mode="nearest")
                th = median_filter(_objetivo_huecos(hs, valid, sps), 9, mode="nearest")
                peso = np.where(valid, np.where(borde, 0.3, 1.0), 0.0) + 0.03
                dt = 1.0 / sps
                z = np.clip(tam * bh / np.maximum(th, 1), 1.0, zmax)
                z = np.exp(_camara_en_rango(np.log(median_filter(z, 15, mode="nearest")), peso, dt, 0.9 * suav,
                                            0.0, math.log(zmax)))
                cw, ch = bw / z, bh / z
                ke = ojo.k_disponible(k_ojo, cw, W)
                lo_x, hi_x = cw * ke / 2, W - cw * ke / 2
                # altura: el sujeto más arriba o más abajo del centro del recuadro; nunca afuera de la imagen
                cy = _camara_en_rango(ty - (alt - 0.5) * ch, peso, dt, 0.5 * suav, ch / 2, H - ch / 2)
                # que el sujeto no se salga del recuadro ni el recuadro de la imagen: donde pasaría, el objetivo pasa
                # a ser la posición más cercana que sirve y pesa más; como se resuelve toda la toma junta, se
                # anticipa y llega suave, sin correcciones de golpe
                # aire hacia donde va: el objetivo se adelanta en el sentido del movimiento (no con el sujeto
                # cortado por el borde, que no es su velocidad real)
                tx = tx + aire_adelante(tx, valid & ~borde, cw, sps, aire)
                # ir a buscar a otro sujeto (o al mismo que reaparece lejos): paneo de velocidad limitada
                tx, paneo = _reencuadres(sel, valid, tx, cw, sps)
                peso = np.where(paneo, np.minimum(peso, 0.5), peso)
                ox, pw = np.clip(tx, lo_x, hi_x), peso.copy()
                cx = _camara(ox, pw, dt, 0.32 * suav)
                for _ in range(8):
                    need = np.zeros(n)
                    for i, s in enumerate(sel):
                        if s is None or paneo[i]:
                            continue
                        m = 0.08 * cw[i]
                        x1, x2 = s["x1"], s["x2"]
                        if borde[i]:  # solo la parte que se ve; no perseguir al que se va
                            x1, x2 = max(x1, 0.02 * W), min(x2, 0.98 * W)
                        lo = x2 + m - cw[i] / 2
                        hi = x1 - m + cw[i] / 2
                        if lo > hi:
                            # no entra entero (alguien muy cerca, el surfista con la tabla): cualquier posición que
                            # muestre solo sujeto sirve y decide el objetivo; centrarlo a la fuerza hacía saltar el
                            # recuadro cada vez que una parte (la tabla) aparecía o dejaba de detectarse
                            lo, hi = hi, lo
                        if cx[i] < lo:
                            need[i] = lo - cx[i]
                        elif cx[i] > hi:
                            need[i] = hi - cx[i]
                    quiero = np.clip(cx + need, lo_x, hi_x)
                    malo = np.abs(quiero - cx) >= 1
                    if not malo.any():
                        break
                    ox = np.where(malo, np.clip(quiero + 0.15 * (quiero - cx), lo_x, hi_x), ox)
                    pw = np.where(malo, np.minimum(pw * 4, 400.0), pw)
                    cx = _camara(ox, pw, dt, 0.32 * suav)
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
        ke = ojo.k_disponible(k_ojo, cw, W)
        CX[ka:kb] = np.clip(cx, cw * ke / 2, W - cw * ke / 2)
        CY[ka:kb] = np.clip(cy, ch / 2, H - ch / 2)
        CW[ka:kb] = cw
        SEL[ka:kb] = [s["gid"] if s is not None else -1 for s in sel]
    if geo is not None and (getattr(geo, "puede_bordes", False) or persp > 0) and ns:
        # zoom extra donde el recuadro vería bordes negros (corrección/estabilización), suave dentro de cada toma
        taus = np.arange(ns) * paso / fps
        KX0 = ojo.k_disponible(k_ojo, CW, W)
        z = geo.zoom_recuadros(taus, CX, CY, CW * KX0, CW / asp, persp=persp)
        for ka, kb in tramos_muestras(ana["cortes"], paso, ns):
            if ka >= ns or kb <= ka:
                continue
            zz = z[ka:kb]
            win = max(1, int(0.6 * sps)) | 1
            zs = gaussian_filter1d(maximum_filter1d(zz, win, mode="nearest"), win / 3.0, mode="nearest")
            z[ka:kb] = np.maximum(zs, zz)
        CW = CW / z
        CX = np.clip(CX, CW * KX0 / 2, W - CW * KX0 / 2)
        CY = np.clip(CY, CW / asp / 2, H - CW / asp / 2)
        KX = KX0
    else:
        KX = ojo.k_disponible(k_ojo, CW, W)
    return {"cx": CX, "cy": CY, "cw": CW, "sel": SEL, "asp": asp, "paso": paso, "persp": persp, "lente": lente_conocido,
            "kx": np.asarray(KX, float) * np.ones(ns),
            "vista_persp": geo.vista_perspectiva(persp) if (geo is not None and persp > 0) else None}


def remapear_sujetos(edicion, viejo, nuevo):
    """Al rehacer el análisis el detector numera los sujetos de nuevo y los elegidos a mano (cambios y sujeto de
    cada toma) quedarían apuntando a números que ya no existen. viejo / nuevo: (paso, fps, ancho, alto, muestras).
    Cada sujeto elegido pasa al del análisis nuevo que ocupa el mismo lugar en ese momento. Devuelve cuántos
    cambió; los que no se encuentran quedan como estaban (al calcular el encuadre se ignoran)."""
    pv, fv, Wv, Hv, mv = viejo
    pn, fn, Wn, Hn, mn = nuevo
    if not mv or not mn:
        return 0

    def caja(m, W, H):
        return (m[3] / W, m[4] / H, m[5] / W, m[6] / H)

    def iou(a, b):
        ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
        iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
        i = ix * iy
        u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i
        return i / u if u > 0 else 0.0

    def nuevo_gid(g, t):
        kv = int(round(t * fv / pv))
        lejos = int(2.0 * fv / pv)
        for dk in sorted(range(-lejos, lejos + 1), key=abs):  # la caja del elegido más cerca de ese momento
            k = kv + dk
            if 0 <= k < len(mv):
                m = next((m for m in mv[k] if m[0] == g), None)
                if m is not None:
                    break
        else:
            return None
        b = caja(m, Wv, Hv)
        kn = int(round(k * pv / fv * fn / pn))
        mejor, best = None, 0.3
        for k2 in (kn, kn - 1, kn + 1):
            if 0 <= k2 < len(mn):
                for m2 in mn[k2]:
                    v = iou(b, caja(m2, Wn, Hn)) + (0.05 if m2[1] == m[1] else 0.0)
                    if v > best:
                        mejor, best = m2[0], v
        return mejor

    def momento(g):  # para el sujeto de una toma: donde se lo ve más grande
        mk, area = None, -1.0
        for k, f in enumerate(mv):
            for m in f:
                if m[0] == g and (m[5] - m[3]) * (m[6] - m[4]) > area:
                    mk, area = k, (m[5] - m[3]) * (m[6] - m[4])
        return None if mk is None else mk * pv / fv

    hechos = 0
    for c in edicion.get("cambios", []):
        if c.get("sujeto") is not None:
            g2 = nuevo_gid(int(c["sujeto"]), float(c["t"]))
            if g2 is not None:
                hechos += int(g2) != int(c["sujeto"])
                c["sujeto"] = int(g2)
    for cfg in (edicion.get("tomas") or {}).values():
        if isinstance(cfg, dict) and cfg.get("sujeto") is not None:
            t = momento(int(cfg["sujeto"]))
            g2 = nuevo_gid(int(cfg["sujeto"]), t) if t is not None else None
            if g2 is not None:
                hechos += int(g2) != int(cfg["sujeto"])
                cfg["sujeto"] = int(g2)
    return hechos


def para_cliente(inf, tray):
    W, H = float(inf["ancho"]), float(inf["alto"])
    return {"paso": tray["paso"], "asp": tray["asp"],
            "cx": np.round(tray["cx"] / W, 5).tolist(), "cy": np.round(tray["cy"] / H, 5).tolist(),
            "cw": np.round(tray["cw"] / W, 5).tolist(), "sel": tray["sel"].tolist(), "persp": tray.get("vista_persp"),
            "lente": bool(tray.get("lente")),
            "kx": np.round(tray["kx"], 4).tolist() if "kx" in tray and float(np.max(tray["kx"], initial=1.0)) > 1.0005
            else None}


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

    def kx(self, s):
        """Ancho extra del gran angular vertical (1 = sin gran angular) para el cuadro fraccional s."""
        k = self.t.get("kx")
        if k is None:
            return 1.0
        si = int(np.clip(np.searchsorted(self.cortes, np.floor(s + 1e-6), side="right") - 1, 0, len(self.tr) - 1))
        ka, kb = self.tr[si]
        p = float(np.clip(s / self.paso, ka, kb - 1))
        i0 = int(math.floor(p))
        i1 = min(i0 + 1, kb - 1)
        f = p - i0
        return float(k[i0] * (1 - f) + k[i1] * f)
