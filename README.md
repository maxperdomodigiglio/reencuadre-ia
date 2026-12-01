# 🎬 Reencuadre IA

App local para **pasar videos horizontales a vertical** siguiendo al sujeto, con **optical flow** para cámaras lentas
suaves y **upscale a 4K** con IA. Pensada para tomas de acción (skate, FPV, deportes), donde el sujeto se mueve
por todo el cuadro.

- 🎯 **Seguimiento y reencuadre**: separa el video en tomas, reconoce a cada persona/tabla/bici/auto/perro y arma
  un recuadro 9:16 (o 4:5, 1:1) que lo sigue con movimiento suave y zoom dinámico.
- 👆 **Editor para elegir a quién seguir**: en cada toma ves las miniaturas de los sujetos y tocás a quién seguir;
  también podés tocar a alguien directo en el video ("seguirlo desde acá"), arrastrar el recuadro para corregirlo
  y eliminar tramos.
- 🌊 **Optical flow (RIFE)**: arregla las rampas de cámara lenta hechas repitiendo cuadros (los "tirones"),
  convierte a 60/120 fps o hace cámara lenta x2/x4 con cuadros intermedios reales.
- 🔍 **Upscale a 4K (Real-ESRGAN)**: exporta en 2160x3840 con más detalle que un escalado común.
- ⚡ Todo corre en tu compu con la placa NVIDIA (CUDA + NVENC). No se sube nada a ningún servidor.

---

## 1. Instalar en Pinokio (directo desde GitHub)

1. Abrí Pinokio → **Discover / Descubrir** → **Download from URL / Descargar desde URL**.
2. Pegá: `https://github.com/maxperdomodigiglio/reencuadre-ia` → descargar.
3. En la app: **Instalar** (baja PyTorch con CUDA y los modelos, ~4 GB, 5–15 min) → **Iniciar** → **Abrir Reencuadre IA**.
4. Para actualizar más adelante: **Actualizar (desde GitHub)** en el menú de la app.

Requisitos: Windows o Linux con placa **NVIDIA** (RTX recomendada). Sin NVIDIA también anda, pero en CPU el
análisis, el optical flow y el 4K son muy lentos. FFmpeg viene incluido (paquete `imageio-ffmpeg`).

Sin Pinokio: `python -m venv env`, activar, `pip install -r requirements.txt`, instalar torch con CUDA
(`pip install torch==2.7.0 torchvision==0.22.0 --index-url https://download.pytorch.org/whl/cu128`) y `python app/server.py`.

## 2. Cómo se usa

1. **Abrir un video**: copialo a la **Carpeta de entrada** (está en el menú de Pinokio) y tocalo en la lista,
   pegá la ruta del archivo (`C:\Users\vos\Videos\toma.mov`) o subilo desde el navegador.
2. **Analizar**: crea una vista previa liviana, separa las tomas, detecta cuadros repetidos y reconoce los sujetos.
3. **Editar** (la vista vertical se actualiza en vivo):
   - **Modo por toma**: *Automático* (elige solo al sujeto principal: prioriza a quien va en tabla o bici, grande y
     centrado), *Seguir sujeto*, *Centrado* o *Fijo* (el recuadro queda donde está en ese momento).
   - **Miniaturas**: tocá un sujeto para seguirlo toda la toma (pasá el mouse y aparece **desde acá** para seguirlo
     desde el momento actual).
   - **En el video**: tocá una caja = seguir a ese sujeto desde ese momento. Arrastrá el recuadro celeste = corregir
     el encuadre en ese momento (se mezcla suave con lo automático).
   - **Ajustes de la toma**: zoom máximo, tamaño del sujeto, altura en el cuadro y suavidad del movimiento.
   - **Eliminar tramos**: marcá **Entrada (I)** y **Salida (O)** → **Eliminar tramo**, o **Eliminar toma**. Al
     reproducir, los tramos eliminados se saltean.
4. **Exportar**: formato (9:16, 4:5, 1:1, 16:9), resolución 1080 o 4K, optical flow, cuadros por segundo, cámara
   lenta, encoder y calidad → **Renderizar**. Los videos quedan en **Videos exportados**.

**Atajos**: espacio = reproducir/pausar · ← → = cuadro a cuadro (Shift = de a 10) · Inicio/Fin = toma anterior/siguiente ·
I / O = marcar entrada/salida.

## 3. Opciones de exportación

| Opción | Qué hace |
|---|---|
| Optical flow en cámaras lentas | Detecta las rampas hechas repitiendo cuadros, rehace la curva de velocidad suave y genera los intermedios con RIFE. El video dura lo mismo y el audio queda sincronizado. |
| 60 / 120 fps | Genera cuadros intermedios para subir los fps (por ejemplo 30 → 60). |
| Cámara lenta x2 / x4 | Alarga el video generando cuadros intermedios (sin audio). |
| 4K · IA | Real-ESRGAN sobre el recorte y después ajuste exacto a 2160x3840. Más nítido, más lento. |
| 4K · Rápido | Escalado bicúbico. |
| Encoder | Automático usa NVENC (GPU) si está; x264 es el más compatible y lento. |

## 4. Estructura del proyecto

```
reencuadre-ia/
├── pinokio.js        ← menú de Pinokio
├── install.js        ← entorno Python 3.11 + PyTorch CUDA (torch.js) + descarga de modelos
├── start.js / update.js / reset.js / torch.js
├── requirements.txt
├── app/
│   ├── server.py              ← servidor local (FastAPI) y trabajos en segundo plano
│   ├── descargar_modelos.py
│   ├── motor/                 ← análisis, encuadre, tiempo (optical flow), RIFE, Real-ESRGAN, render
│   └── web/                   ← editor (HTML + JS, sin dependencias)
├── entrada/      ← poné acá tus videos            (no se sube a GitHub)
├── salidas/      ← videos exportados              (no se sube a GitHub)
├── proyectos/    ← análisis y ediciones           (no se sube a GitHub)
└── modelos/      ← YOLO, RIFE y Real-ESRGAN       (no se sube a GitHub)
```

## 5. Problemas comunes

- **Dice "Sin GPU"**: en el menú, **Reset** y después **Instalar** de nuevo (reinstala PyTorch con CUDA).
- **Un sujeto no aparece en la lista**: si es muy chico o está tapado, arrastrá el recuadro para encuadrarlo a mano o usá el modo *Fijo*.
- **Videos HDR / 10 bits (D-Log, HLG)**: se exportan en 8 bits SDR; los colores pueden verse lavados.
- **Modelo de sujetos**: por defecto YOLO11m. Con la variable `REENCUADRE_YOLO=yolo11l.pt` usa uno más preciso (más lento).

## Licencias

El código de esta app es MIT. Usa [Ultralytics YOLO](https://github.com/ultralytics/ultralytics) (AGPL-3.0),
[RIFE / Practical-RIFE](https://github.com/hzwer/Practical-RIFE) (MIT) y
[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause); los pesos se bajan de sus publicaciones originales.
