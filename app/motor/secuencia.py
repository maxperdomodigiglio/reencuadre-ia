"""Secuencia: varios videos ya renderizados (uno por proyecto) unidos en un video final.

Entre clip y clip va un corte o una transición (fundido cruzado, a negro, a blanco o barrido). Con transiciones los
clips se solapan la duración de la transición (como en cualquier editor) y el video se vuelve a codificar; si son
todos cortes y los clips son iguales en tamaño, fps y formato se unen sin recodificar (sin pérdida y en segundos)."""
import os
import subprocess
import time

from . import ffm, render

XFADE = {"fundido": "fade", "negro": "fadeblack", "blanco": "fadewhite", "barrido": "wipeleft"}
PIX = {"h264": "yuv420p", "h265_10": "yuv420p10le", "prores_hq": "yuv422p10le", "prores_4444": "yuv444p10le"}


def sondear(path):
    i = ffm.info(path)
    return {"archivo": path, "dur": float(i["duracion"]), "fps": ffm.fps_frac(i), "w": i["ancho"], "h": i["alto"],
            "audio": bool(i["audio"]), "codec": i["codec"]}


def duraciones_union(durs, uniones):
    """Duración real de cada transición: no más del 45 % de los clips que toca (así dos transiciones seguidas
    nunca se pisan). uniones[j] = {"tipo", "dur"} entre el clip j y el j+1."""
    out = []
    for j, u in enumerate(uniones):
        tipo = (u or {}).get("tipo") or "corte"
        d = float((u or {}).get("dur") or 0.5)
        if tipo not in XFADE:
            out.append(("corte", 0.0))
            continue
        d = min(d, 0.45 * durs[j], 0.45 * durs[j + 1])
        out.append((tipo, d) if d >= 0.04 else ("corte", 0.0))
    return out


def largo_total(durs, uniones):
    return sum(durs) - sum(d for _, d in duraciones_union(durs, uniones))


def necesita_recodificar(uniones):
    return any(((u or {}).get("tipo") or "corte") in XFADE for u in uniones)


def _correr(args, total, progreso, cancel, log_path):
    """Corre ffmpeg leyendo su avance (-progress) para la barra; cancela matando el proceso."""
    with open(log_path, "w", encoding="utf-8", errors="ignore") as logf:
        proc = ffm.popen(args, stdout=subprocess.PIPE, stderr=logf, text=True, bufsize=1)
        try:
            for linea in proc.stdout:
                if cancel is not None and cancel.is_set():
                    proc.kill()
                    proc.wait()
                    raise render.Cancelado()
                if linea.startswith("out_time_us=") or linea.startswith("out_time_ms="):
                    try:
                        t = int(linea.split("=", 1)[1]) / 1e6
                    except ValueError:
                        continue
                    progreso(max(0.0, min(1.0, t / max(total, 1e-3))), max(0.0, t))
            proc.wait()
        except BaseException:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            raise
    if proc.returncode != 0:
        raise RuntimeError("FFmpeg no pudo unir la secuencia: " +
                           open(log_path, encoding="utf-8", errors="ignore").read()[-700:])


def unir(clips, uniones, op, salida, progreso, cancel=None):
    """clips: lista de sondear(); uniones: len(clips) - 1 dicts {tipo, dur}. Escribe `salida` (vía un .tmp)."""
    fmt = op.get("formato", "h264")
    if fmt not in render.FORMATOS:
        fmt = "h264"
    ext = render.FORMATOS[fmt]["ext"]
    tmp = salida[: -len(ext)] + ".tmp" + ext
    log_path = salida + ".log"
    durs = [c["dur"] for c in clips]
    tr = duraciones_union(durs, uniones)
    total = sum(durs) - sum(d for _, d in tr)
    con_audio = any(c["audio"] for c in clips)
    W, H = clips[0]["w"], clips[0]["h"]
    fps = max(c["fps"] for c in clips)
    copiar = (all(t == "corte" for t, _ in tr) and all(c["fps"] == fps and c["w"] == W and c["h"] == H and
                                                       c["codec"] == clips[0]["codec"] for c in clips) and
              len({c["audio"] for c in clips}) == 1)
    args = ["-hide_banner", "-v", "error", "-y", "-nostats", "-progress", "pipe:1"]
    enc = "copia"
    if copiar:
        lista = salida + ".lista.txt"
        with open(lista, "w", encoding="utf-8") as fh:
            for c in clips:
                fh.write("file '%s'\n" % c["archivo"].replace("\\", "/").replace("'", "'\\''"))
        args += ["-f", "concat", "-safe", "0", "-i", lista, "-map", "0:v:0"] + (["-map", "0:a:0"] if con_audio else [])
        args += ["-c", "copy"]
        if fmt == "h265_10" or clips[0]["codec"] == "hevc":
            args += ["-tag:v", "hvc1"]
    else:
        lista = None
        for c in clips:
            args += ["-i", c["archivo"]]
        pix = PIX[fmt]
        fr = "%d/%d" % (fps.numerator, fps.denominator)
        f = []
        for i, c in enumerate(clips):
            f.append("[%d:v:0]fps=%s,scale=%d:%d:flags=bicubic,setsar=1,format=%s,settb=AVTB,setpts=PTS-STARTPTS[v%d]"
                     % (i, fr, W, H, pix, i))
            if con_audio:
                if c["audio"]:
                    f.append("[%d:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                             "asetpts=PTS-STARTPTS,apad,atrim=0:%.4f[a%d]" % (i, c["dur"], i))
                else:
                    f.append("anullsrc=r=48000:cl=stereo,aformat=sample_fmts=fltp,atrim=0:%.4f[a%d]" % (c["dur"], i))
        cv, ca, largo = "v0", "a0", durs[0]
        for j, (tipo, d) in enumerate(tr):
            k = j + 1
            nv, na = "vx%d" % k, "ax%d" % k
            if tipo == "corte":
                f.append("[%s][v%d]concat=n=2:v=1:a=0[%s]" % (cv, k, nv))
                if con_audio:
                    f.append("[%s][a%d]concat=n=2:v=0:a=1[%s]" % (ca, k, na))
                largo += durs[k]
            else:
                off = max(0.0, largo - d - 0.5 / float(fps))  # medio cuadro de margen por si la duración vino redondeada
                f.append("[%s][v%d]xfade=transition=%s:duration=%.4f:offset=%.4f[%s]" % (cv, k, XFADE[tipo], d, off, nv))
                if con_audio:  # el audio se solapa lo mismo que el video: siguen sincronizados
                    f.append("[%s][a%d]acrossfade=d=%.4f:c1=tri:c2=tri[%s]" % (ca, k, largo - off, na))
                largo = off + durs[k]
            cv, ca = nv, na
        args += ["-filter_complex", ";".join(f), "-map", "[%s]" % cv] + (["-map", "[%s]" % ca] if con_audio else [])
        enc = render.elegir_encoder(fmt, op.get("encoder"), W, H)
        args += render._limitar_hilos(render._args_encoder(fmt, enc, op.get("calidad", "alta"), W, H, fps), op)
        if con_audio:
            args += ["-c:a", "pcm_s24le"] if ext == ".mov" else ["-c:a", "aac", "-b:a", "320k"]
    if ext == ".mp4":
        args += ["-movflags", "+faststart"]
    args += [tmp]
    t0 = time.time()
    try:
        _correr(args, total, lambda fr_, t: progreso(fr_, "Uniendo los clips: %d de %d s" % (round(t), round(total))), cancel, log_path)
        os.replace(tmp, salida)
    finally:
        for x in (tmp, lista, log_path):
            try:
                if x and os.path.exists(x):
                    os.remove(x)
            except OSError:
                pass
    return {"archivo": salida, "nombre": os.path.basename(salida), "tam": [W, H], "fps": float(fps),
            "formato": render.FORMATOS[fmt]["nombre"], "encoder": enc, "duracion": round(total, 2),
            "segundos_union": round(time.time() - t0, 1)}
