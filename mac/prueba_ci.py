"""Prueba de humo de la app de Mac (GitHub Actions, macos-latest): arranca el servidor instalado, analiza y renderiza un
clip de prueba con corrección de lente, optical flow y los tres formatos. Informa con anotaciones ::notice/::error."""
import json
import os
import subprocess
import sys
import time
import urllib.request

RAIZ = os.path.expanduser("~/Library/Application Support/Reencuadre IA")
PY = os.path.join(RAIZ, "env", "bin", "python")
DATOS = os.path.expanduser("~/prueba-reencuadre")
B = "http://127.0.0.1:7899"
errores = []


def nota(titulo, texto, mal=False):
    texto = str(texto).replace("\n", " | ")[:900]
    print("::%s title=%s::%s" % ("error" if mal else "notice", titulo, texto), flush=True)
    if mal:
        errores.append(titulo)


def api(ruta, datos=None, metodo=None):
    req = urllib.request.Request(B + ruta, data=None if datos is None else json.dumps(datos).encode(),
                                 headers={"Content-Type": "application/json"}, method=metodo)
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())


def esperar(j, etiqueta):
    t0 = time.time()
    while True:
        r = api("/api/trabajos/" + j["id"])
        if r["estado"] in ("listo", "error", "cancelado"):
            dt = time.time() - t0
            if r["estado"] != "listo":
                nota(etiqueta, "%s: %s" % (r["estado"], r.get("error")), True)
            return r, dt
        time.sleep(2)


# ---- PyTorch y MPS, y el muestreo armado para MPS contra el de la CPU
r = subprocess.run([PY, "-c", """
import sys, json
sys.path.insert(0, %r)
import torch, torch.nn.functional as F
from motor import gpu
info = {"torch": torch.__version__, "mps": torch.backends.mps.is_available(), "dispositivo": gpu.dispositivo(),
        "chip": gpu.chip_apple()}
if info["mps"]:
    x = torch.rand(1, 3, 300, 400); g = torch.rand(1, 200, 150, 2) * 2.2 - 1.1
    a = F.grid_sample(x, g, mode="bicubic", padding_mode="border", align_corners=False)
    b = gpu.grid_sample(x.to("mps"), g.to("mps"), mode="bicubic", padding_mode="border", align_corners=False).cpu()
    info["dif_bicubico_mps"] = float((a - b).abs().max())
    a = F.grid_sample(x, g, mode="bilinear", padding_mode="border", align_corners=True)
    b = gpu.grid_sample(x.to("mps"), g.to("mps"), mode="bilinear", padding_mode="border", align_corners=True).cpu()
    info["dif_bilineal_mps"] = float((a - b).abs().max())
print(json.dumps(info))
""" % os.path.join(RAIZ, "app")], capture_output=True, text=True)
nota("PyTorch", r.stdout.strip() or r.stderr[-800:], r.returncode != 0)

# ---- velocidad de las redes en la GPU de la Mac: float32 contra float16 (¿mismo resultado?) y decodificación
r = subprocess.run([PY, "-c", """
import sys, time, json, os
sys.path.insert(0, %r)
import torch
from motor import gpu, modelos, upscale as U, rife as R
dev = gpu.dispositivo()
out = {"dispositivo": dev}
if dev == "mps":
    sd = modelos.descargar("realesr-general-x4v3.pth")
    x = torch.rand(1, 3, 540, 960, device=dev)
    res = {}
    for media in (False, True):
        net = U.cargar(sd, dev, half=media)
        xi = x.half() if media else x
        U.escalar(net, xi); torch.mps.synchronize()
        t = time.time()
        for _ in range(3):
            y = U.escalar(net, xi)
        torch.mps.synchronize()
        res[media] = (y.float(), (time.time() - t) / 3)
    out["esrgan_ms_fp32"] = round(1000 * res[False][1]); out["esrgan_ms_fp16"] = round(1000 * res[True][1])
    out["esrgan_dif_max"] = round(float((res[False][0] - res[True][0]).abs().max()), 4)
    out["esrgan_nan"] = bool(torch.isnan(res[True][0]).any())
    rp = modelos.descargar("rife49.pth")
    a, b = torch.rand(1, 3, 544, 960, device=dev), torch.rand(1, 3, 544, 960, device=dev)
    rr = {}
    for media in (False, True):
        net = R.cargar(rp, dev, half=media)
        aa, bb = (a.half(), b.half()) if media else (a, b)
        net(aa, bb, 0.5); torch.mps.synchronize()
        t = time.time()
        for _ in range(3):
            y = net(aa, bb, 0.5)
        torch.mps.synchronize()
        rr[media] = (y.float(), (time.time() - t) / 3)
    out["rife_ms_fp32"] = round(1000 * rr[False][1]); out["rife_ms_fp16"] = round(1000 * rr[True][1])
    out["rife_dif_max"] = round(float((rr[False][0] - rr[True][0]).abs().max()), 4)
    out["rife_nan"] = bool(torch.isnan(rr[True][0]).any())
print(json.dumps(out))
""" % os.path.join(RAIZ, "app")], capture_output=True, text=True)
nota("Redes en la GPU de la Mac (fp32 / fp16)", r.stdout.strip() or r.stderr[-800:], r.returncode != 0)

r = subprocess.run([PY, "-c", "import sys; sys.path.insert(0, %r); from motor.regulador import Regulador; "
                    "g = Regulador(); g._medir(); print(g.activo, g.estado_mac, repr(g.texto()))" % os.path.join(RAIZ, "app")],
                   capture_output=True, text=True)
nota("Regulador térmico", r.stdout.strip() or r.stderr[-800:], r.returncode != 0 or not r.stdout.startswith("True"))

# ---- servidor
os.makedirs(DATOS, exist_ok=True)
log = open(os.path.join(DATOS, "servidor.log"), "w")
srv = subprocess.Popen([PY, os.path.join(RAIZ, "app", "server.py")], cwd=RAIZ, stdout=log, stderr=subprocess.STDOUT,
                       env=dict(os.environ, PORT="7899", REENCUADRE_DATOS=DATOS, PYTHONUNBUFFERED="1"))
for _ in range(240):
    try:
        sistema = api("/api/sistema")
        break
    except Exception:
        time.sleep(1)
else:
    log.close()
    nota("Servidor", open(os.path.join(DATOS, "servidor.log")).read()[-900:], True)
    sys.exit(1)
nota("Sistema", "v%s · GPU %s · encoders %s · ffmpeg %s" % (sistema["version"], json.dumps(sistema["gpu"]),
                                                          ",".join(sistema["encoders"]), sistema["ffmpeg"]))

# ---- clip de prueba: 4:3 con movimiento (para el optical flow) y personas no hacen falta
sys.path.insert(0, os.path.join(RAIZ, "app"))
ff = subprocess.run([PY, "-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"], capture_output=True, text=True).stdout.strip()
clip = os.path.join(DATOS, "prueba.mp4")
subprocess.run([ff, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1440x1080:rate=30", "-t", "4",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", clip], check=True)
# decodificación con VideoToolbox: mismos cuadros que con el procesador, y cuánto tarda cada uno
r = subprocess.run([PY, "-c", """
import sys, time, hashlib, json
sys.path.insert(0, %r)
from motor import ffm
clip = %r
inf = ffm.info(clip)
res = {}
for hw in (None, "videotoolbox"):
    t = time.time()
    hs = [bytes(b) for b in ffm._leer(clip, inf["ancho"], inf["alto"], "yuv420p16le", None, None, False, False, hw)]
    res[str(hw)] = (hs, time.time() - t)
a, b = res["None"][0], res["videotoolbox"][0]
import numpy as np
dif = [np.abs(np.frombuffer(x, np.uint16).astype(np.int32) - np.frombuffer(y, np.uint16)) for x, y in zip(a, b) if len(x) == len(y)]
print(json.dumps({"cuadros": len(a), "iguales_vt": sum(x == y for x, y in zip(a, b)), "cuadros_vt": len(b),
                  "dif_max_16b": int(max(d.max() for d in dif)) if dif else None, "dif_media_16b": round(float(np.mean([d.mean() for d in dif])), 2) if dif else None,
                  "s_cpu": round(res["None"][1], 2), "s_vt": round(res["videotoolbox"][1], 2), "hw_malo": list(map(list, ffm._HW_MAL))}))
""" % (os.path.join(RAIZ, "app"), clip)], capture_output=True, text=True)
nota("Decodificación VideoToolbox", r.stdout.strip() or r.stderr[-800:], r.returncode != 0)

p = api("/api/proyectos/ruta", {"ruta": clip})
pid = p["id"]
corr = p["correccion"]
corr["lente"].update({"fuente": "generico", "generico": "equidistante", "fov": 140, "intensidad": 0.7})
corr["estirar"].update({"activo": True, "intensidad": 0.8})
corr["ca"] = {"r": 0.2, "b": -0.2}
api("/api/proyectos/%s/correccion" % pid, corr, "PUT")
j = api("/api/proyectos/%s/analizar" % pid, {})
r, dt = esperar(j, "Análisis")
nota("Análisis", "%s en %.0f s" % (r["estado"], dt), r["estado"] != "listo")

if r["estado"] == "listo":
    for fmt, extra in (("h264", {"fps_salida": 60}), ("h265_10", {}), ("prores_hq", {}), ("prores_4444", {})):
        op = {"aspecto": "9:16", "res": "1080", "upscale": "rapido", "arreglar": True, "fps_salida": None, "lenta": 1,
              "formato": fmt, "encoder": "auto", "calidad": "alta", "audio": False, "color": True, "regular": True}
        op.update(extra)
        j = api("/api/proyectos/%s/render" % pid, op)
        r, dt = esperar(j, "Render " + fmt)
        res = r.get("resultado") or {}
        nota("Render " + fmt, "%s en %.0f s · encoder %s · %s · %s cuadros · regulador %s" % (
            r["estado"], dt, res.get("encoder"), res.get("formato"), res.get("cuadros"), json.dumps(res.get("regulador"))),
            r["estado"] != "listo")

srv.terminate()
log.close()
texto = open(os.path.join(DATOS, "servidor.log")).read()
if errores:
    nota("Log del servidor", texto[-900:], False)
print(texto[-4000:])
sys.exit(1 if errores else 0)
