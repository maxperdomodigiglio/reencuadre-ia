"""Copias de Retimorph abiertas en esta PC (de esta instalación).

Cada servidor se anota al arrancar en logs/servidores/<pid>.json (puerto, versión y la hora exacta en que arrancó el
proceso) y se borra al salir. Sirve para:
  - no abrir un segundo servidor si ya hay uno (dos copias harían el mismo render a la vez: el doble de calor);
  - que al cerrar Retimorph (la ventana o el botón ⏻) se apaguen todas las copias, con sus FFmpeg.
La hora de arranque del proceso evita confundirlo con otro programa que haya reusado el mismo número de proceso.
"""
import json
import os
import time


def carpeta(raiz):
    return os.path.join(raiz, "logs", "servidores")


def _proceso(pid):
    try:
        import psutil
        return psutil.Process(int(pid))
    except Exception:
        return None


def _creado(pid):
    p = _proceso(pid)
    try:
        return p.create_time() if p is not None else None
    except Exception:
        return None


def vivo(e):
    """La entrada es de un proceso que sigue corriendo (y no de otro que reusó el número)."""
    c = _creado(e.get("pid", -1))
    return c is not None and abs(c - float(e.get("creado", 0))) < 2.0


def registrar(raiz, puerto, version):
    os.makedirs(carpeta(raiz), exist_ok=True)
    pid = os.getpid()
    e = {"pid": pid, "puerto": int(puerto), "version": version, "creado": _creado(pid) or time.time(), "t": time.time()}
    f = os.path.join(carpeta(raiz), "%d.json" % pid)
    with open(f, "w", encoding="utf-8") as fh:
        json.dump(e, fh)
    return f


def quitar(raiz, pid=None):
    try:
        os.remove(os.path.join(carpeta(raiz), "%d.json" % (pid or os.getpid())))
    except OSError:
        pass


def listar(raiz):
    """Las copias que siguen vivas (las anotaciones de procesos que ya no están se borran)."""
    out = []
    d = carpeta(raiz)
    if not os.path.isdir(d):
        return out
    for n in os.listdir(d):
        if not n.endswith(".json"):
            continue
        f = os.path.join(d, n)
        try:
            with open(f, encoding="utf-8") as fh:
                e = json.load(fh)
        except Exception:
            continue
        if vivo(e):
            out.append(e)
        else:
            try:
                os.remove(f)
            except OSError:
                pass
    return sorted(out, key=lambda e: e.get("t", 0))


def terminar(pid):
    """Termina el proceso y todos sus hijos (FFmpeg)."""
    p = _proceso(pid)
    if p is None:
        return
    try:
        hijos = p.children(recursive=True)
    except Exception:
        hijos = []
    for x in hijos + [p]:
        try:
            x.kill()
        except Exception:
            pass


def apagar_otros(raiz):
    """Apaga las demás copias de esta instalación (no a sí mismo). Devuelve cuántas apagó."""
    n = 0
    for e in listar(raiz):
        if e["pid"] != os.getpid():
            terminar(e["pid"])
            quitar(raiz, e["pid"])
            n += 1
    return n
