"""Baja de antemano los modelos (lo usa install.js). Si algo falla, la app los vuelve a intentar al usarlos."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from motor import modelos  # noqa: E402


def main():
    ok = True
    for nombre in modelos.URLS:
        try:
            print("Descargando %s …" % nombre, flush=True)
            modelos.descargar(nombre, lambda f: print("  %3d%%" % (f * 100), end="\r", flush=True))
            print("  listo        ", flush=True)
        except Exception as e:
            ok = False
            print("  No se pudo bajar %s: %s (se reintenta al usarlo)" % (nombre, e), flush=True)
    try:
        print("Descargando %s …" % modelos.YOLO, flush=True)
        modelos.nuevo_yolo()
        print("  listo", flush=True)
    except Exception as e:
        ok = False
        print("  No se pudo bajar YOLO: %s (se reintenta al usarlo)" % e, flush=True)
    info = modelos.info_gpu()
    print("GPU:", info.get("nombre") or "no detectada (va a usar la CPU)", "· torch", info.get("torch"), flush=True)
    print("Modelos en", modelos.CARPETA, "—", "todo listo" if ok else "con avisos", flush=True)


if __name__ == "__main__":
    main()
