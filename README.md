# 🎬 Retimorph

**ADVANCED VIDEO PROCESSING** · *Reframe. Reshape. Retiming.*
FPV • Gyro Stabilization • Optical Flow • Color • Lens Correction

(Antes se llamaba **Reencuadre IA**.) App local para **pasar videos horizontales a vertical** siguiendo al sujeto, con **estabilización por giroscopio**,
**corrección de lente**, **color**, **optical flow** para cámaras lentas suaves y **upscale a 4K** con IA.
Pensada para tomas de acción (skate, FPV, deportes), donde el sujeto se mueve por todo el cuadro.

- 🎯 **Seguimiento y reencuadre**: separa el video en tomas, reconoce a cada persona/tabla/bici/auto/perro y arma
  un recuadro 9:16 (o 4:5, 1:1) que lo sigue con movimiento suave y zoom dinámico.
- 👆 **Editor para elegir a quién seguir**: tocás a quién seguir en cada toma (o directo en el video), arrastrás el
  recuadro para corregirlo y eliminás tramos.
- 🧭 **Estabilización con giroscopio**: detecta solo el giroscopio que traen los videos de GoPro, DJI O4, Insta360,
  Sony… o usás un archivo aparte (blackbox de Betaflight `.bbl/.bfl`, `.gcsv`, `.csv`). Sincroniza sola, nivela el
  horizonte, corrige el rolling shutter y hace el zoom justo para que no se vean bordes.
- 🔭 **Lente**: corrige el ojo de pez (con intensidad), estira 4:3 a 16:9 sin deformar el centro, corrige la
  aberración cromática y el viñeteo. Usa el perfil que trae el video o una base de ~9800 lentes.
- 🎨 **Color**: espacio de la cámara (D-Log, S-Log3, V-Log, Apple Log, LogC, HLG… o el LUT `.cube` del fabricante,
  como el de D-Log M de DJI), corrección para todas las tomas o por toma (exposición, temperatura, contraste,
  sombras/luces, saturación, ruedas lift/gamma/gain), LUT creativo, balance automático, histograma RGB y forma de onda.
- 🌊 **Optical flow (RIFE)**: curva de velocidad dibujada en la línea de tiempo (rampas de cámara lenta o rápida
  justo donde querés), arreglo de rampas hechas repitiendo cuadros, 60/120 fps y cámara lenta x2/x4.
- 🔍 **Upscale a 4K (Real-ESRGAN)** y exportación en **H.264**, **H.265 10 bits**, **ProRes 422 HQ** o **ProRes 4444**.
  Todo se procesa en coma flotante; las fuentes de 10/12 bits se leen en 16 bits.
- 🎬 **Transiciones** entre las partes del montaje (corte, fundido cruzado, a negro, a blanco y barrido), una general
  o una distinta en cada unión, desde el cuadro de transiciones.
- ⏪ **Reversa**: reproducir hacia atrás (J / K / L) y dar vuelta una parte o el clip entero para que el render salga al revés.
- 🎞 **Secuencias**: varios proyectos uno detrás de otro, con cortes o transiciones, exportados como un solo video.
- 🌐 **Español o inglés**: el selector **ES / EN** de arriba cambia toda la interfaz (también desde el iPad).
- ⚡ Corre en tu compu con la placa NVIDIA (CUDA + NVENC) o en una Mac con chip Apple. No se sube nada a ningún servidor.

---

## 1. Instalar en Pinokio (directo desde GitHub)

1. Abrí Pinokio → **Discover / Descubrir** → **Download from URL / Descargar desde URL**.
2. Pegá: `https://github.com/maxperdomodigiglio/reencuadre-ia` → descargar.
3. En la app: **Instalar** (baja PyTorch con CUDA y los modelos, ~4 GB, 5–15 min) → **Iniciar** → **Abrir Retimorph**.
4. Para actualizar más adelante: **Actualizar (desde GitHub)** en el menú de la app (instala también las
   dependencias nuevas).

Requisitos: Windows o Linux con placa **NVIDIA** (RTX recomendada). Sin NVIDIA también anda, pero en CPU el
análisis, el optical flow y el 4K son muy lentos. FFmpeg viene incluido (paquete `imageio-ffmpeg`).

### Instalador de Windows (sin Pinokio)

En [Releases](https://github.com/maxperdomodigiglio/reencuadre-ia/releases) está **Retimorph-Setup-x.y.z.exe**
(unos 20 MB, Windows 10/11 de 64 bits). Se instala para tu usuario (no pide administrador) y durante la instalación
baja Python, PyTorch (con CUDA si hay placa NVIDIA; si no, la versión para procesador) y los modelos: unos 4 GB la
primera vez, con el avance en una ventana negra. Queda **Retimorph** en el menú Inicio y el escritorio: se abre en
su propia ventana y al cerrarla se apaga. Tus videos van en **Documentos\Retimorph** (`entrada`, `salidas`,
`luts`); si ya tenías la versión anterior, se sigue usando **Documentos\Reencuadre IA** y los accesos viejos se reemplazan. Si algo falla, **Reparar instalación** en el menú Inicio vuelve a revisar los componentes.
Como el instalador no está firmado, Windows puede mostrar "Windows protegió tu PC": *Más información* → *Ejecutar de
todas formas*. El instalador es NSIS (`windows/reencuadre-ia.nsi`): lo compila GitHub Actions al publicar una versión
(`git tag vX.Y.Z`, o a mano en Actions → *Instalador de Windows* → *Run workflow*), o en Linux/Windows con
`makensis -DVERSION=1.8.4 -DUV=ruta/a/uv.exe windows/reencuadre-ia.nsi`.

### Usarlo desde el iPad o el celular (misma red)

Con el programa abierto en la PC, tocá **📱 iPad** arriba a la derecha y activá el acceso desde la red: aparece un
código QR. Escanealo con la cámara del iPad y se abre el programa completo (editor, color, render). Solo entran
dispositivos de tu red local, y con la clave que trae el QR (queda guardada en el iPad; "Cambiar la clave" desconecta
a todos). Desde internet no se puede entrar. En Windows, la primera vez aceptá el aviso del Firewall para Python; si
tu WiFi figura como red pública, pasala a privada.

**En el iPhone se abre la versión Light**, armada para pantalla chica: pestañas abajo (Clips · Trabajos · Videos),
subir videos desde el carrete (con análisis automático), vista previa del encuadre con el formato elegido (9:16, 4:5,
1:1, 16:9), exportar con lo básico (resolución, archivo, calidad, temperatura) y bajar el video terminado al teléfono
con «Guardar». El render siempre lo hace la PC. Para montaje, color o elegir sujetos, el botón **Completa** abre el
editor entero (y **📱 Light** vuelve). En el iPad se abre la versión completa.

### App para Mac con chip Apple (M1 en adelante)

En [Releases](https://github.com/maxperdomodigiglio/reencuadre-ia/releases) está **Retimorph-Mac-x.y.z.dmg**
(también en `.zip`). Arrastrá **Retimorph** a Aplicaciones (si tenías *Reencuadre IA*, podés borrarla) y abrila. La primera vez se abre la Terminal y baja
Python, PyTorch y los modelos (unos 1,5 GB); al terminar se abre la app sola. Usa la **GPU del chip** (Metal/MPS) para
el seguimiento, el optical flow y el 4K, y el **motor de video del chip** (VideoToolbox) para exportar H.264, H.265
de 10 bits y ProRes 422 HQ. El regulador frena si macOS avisa que el equipo está caliente. El editor se abre en una
ventana de Chrome (o en tu navegador); el servidor se apaga solo a los 15 minutos sin uso. Tus videos van en
**Películas/Retimorph** (`entrada`, `salidas`, `luts`; si ya existía **Películas/Reencuadre IA**, se sigue usando esa);
la instalación queda en `~/Library/Application Support/Reencuadre IA` (borrando la carpeta `env` se reinstala).
Como la app no está firmada por Apple, la primera vez macOS no la deja abrir: andá a **Ajustes del Sistema →
Privacidad y seguridad**, abajo de todo **Abrir de todos modos**, y confirmá. Se arma con `mac/armar_app.sh` (GitHub
Actions la arma, la prueba en una Mac y la publica con cada versión).

Sin Pinokio ni instalador: `python -m venv env`, activar, `pip install -r requirements.txt`, instalar torch con CUDA
(`pip install torch==2.7.0 torchvision==0.22.0 --index-url https://download.pytorch.org/whl/cu128`) y `python app/server.py`.

## 2. Cómo se usa

1. **Biblioteca de clips** (la pantalla de inicio, botón **📁 Clips** arriba): **+ Agregar videos** sube varios a la
   vez (o soltalos en cualquier lugar de la pantalla), los toma de la **Carpeta de entrada** o de una ruta: la de un
   video (`C:\Users\vos\Videos\toma.mov`) o la de una **carpeta**, que suma todos sus videos sin copiarlos en una
   carpeta de la biblioteca con ese nombre. Con *Analizar al agregar* cada video se analiza solo (uno detrás de otro,
   con la corrección automática) y la tarjeta muestra el avance.
   - **Vistas**: grilla en tres tamaños (**S** compacto, **M** normal, **L** grande; las columnas se acomodan solas al
     ancho de la ventana) o **lista** (☰) con duración, resolución, carpeta, estado y fecha. Se ordena por más recientes,
     más antiguos, nombre o duración, se filtra por *Sin analizar* / *Analizados* y se busca por nombre.
   - **Carpetas = proyectos**: cada carpeta de la izquierda guarda sus clips **y sus secuencias** (aparecen debajo de
     ella al desplegarla; ▸/▾). Al lado de cada carpeta está la cantidad de clips y, en amarillo, los que faltan
     analizar. Las secuencias que no están en ninguna carpeta van en *Secuencias*. La secuencia abierta (o la última
     que abriste) se marca en celeste y, si se está renderizando, muestra el porcentaje.
   - **Mover**: arrastrá clips a una carpeta (o a *Sin carpeta*), o a una secuencia para sumarlos al final; arrastrá
     una secuencia a una carpeta, o a *Secuencias* para sacarla. También desde el menú.
   - **Menú contextual**: clic derecho (o **⋯**) en un clip, una carpeta o una secuencia: abrir, analizar, crear una
     secuencia, agregar a una secuencia, mover a carpeta, renombrar, duplicar (secuencias), ver los clips de una
     secuencia, borrar.
   - **Selección**: el círculo de cada tarjeta (o Ctrl / Mayús + clic) selecciona varios; la barra verde ofrece
     **🎞 Crear secuencia** (con esos clips, en el orden en que se ven, dentro de la carpeta abierta), agregarlos a una
     secuencia, moverlos, analizarlos o borrarlos (borra el análisis y la edición, no el video original). Esc
     deselecciona. Un toque en la tarjeta abre el clip.
2. **Corrección** (antes de analizar; la vista previa muestra un cuadro corregido y podés compararlo con el original):
   - **Giroscopio y estabilización**: si el video trae giroscopio aparece *Giroscopio encontrado*. Si no, **Subir
     archivo de giroscopio** (blackbox, `.gcsv`, `.csv` o un video con giroscopio). Tocá **Sincronizar** (o analizá
     directo: sincroniza sola). Ajustes: *Suavizado*, *Seguir giros rápidos* (suaviza menos en los giros bruscos para
     no perder la escena), *Bloqueo de horizonte* (0–100 %) y *Ajuste de rollo*, *Zoom máximo*, cómo se calcula el
     zoom (según el recuadro vertical, el cuadro completo, fijo o sin zoom) y la lectura del sensor para el
     rolling shutter (viene del perfil del lente si lo tiene).
   - **Lente**: el perfil que trae el video (DJI, GoPro), uno de la base (buscá por cámara y lente), o uno genérico
     eligiendo el campo de visión. *Corregir ojo de pez* va de 0 % (como sale de la cámara) a 100 % (rectilíneo).
   - **Relación de aspecto**: *Estirar 4:3 a 16:9*; con *Estirado no lineal* al 100 % el centro conserva las
     proporciones y se estiran los bordes.
   - **Aberración cromática y viñeteo**: rojo y azul por separado (o **Auto**) y viñeteo.
3. **Analizar**: aplica la corrección, crea la vista previa, separa las tomas, detecta cuadros repetidos y
   reconoce los sujetos. Si después cambiás la corrección, la app te avisa que hay que volver a analizar.
4. **Editar**. El editor ocupa toda la ventana en cuatro zonas: la **barra de arriba**, el **área de visualización**
   (el **original** y el **resultado** uno al lado del otro, lo más grandes que entran, siempre sincronizados), el
   **inspector** a la derecha y el **montaje** abajo (línea de tiempo y curva de velocidad).
   - **Ampliar**: ⤢ (o las teclas **1** y **2**) agranda el original o el resultado; el otro queda chico en una esquina,
     sincronizado. Esc (o ⤢ de nuevo) vuelve. Doble clic en el resultado también lo amplía.
   - **Inspector**: pestañas **Encuadre**, **Color** (con medidor y filtros) y **Exportar** (con *Opciones avanzadas*
     plegadas); cada bloque se pliega tocando su título y **⟩** oculta el inspector entero para ver los videos más
     grandes (vuelve con el riel de la derecha). En *Exportar* se ve cuánto falta del render aunque estés en otra pestaña.
   - El montaje y la velocidad también se pliegan (▾). En pantallas bajas la velocidad arranca plegada.
   - Pasando el mouse sobre cualquier control aparece qué hace; las explicaciones largas están en los botones
     **ⓘ Cómo se usa**, **Atajos** y **Qué hace**.
   - En pantallas angostas (iPad vertical) todo va en una columna.
   - **Modo por toma**: *Automático*, *Seguir sujeto*, *Centrado* o *Fijo*; ajustes de zoom, tamaño, altura y suavidad.
   - **Miniaturas / video**: tocá un sujeto para seguirlo (o *desde acá*); arrastrá el recuadro para corregirlo.
   - **Perspectiva del recuadro**: en un gran angular, lo que está cerca del borde sale estirado a lo ancho; si el
     recuadro sigue a alguien por el borde, lo deforma. Con *Que el sujeto no se deforme* el recuadro se toma de una
     versión del cuadro "des-estirada" a lo ancho (proyección conforme en horizontal): el sujeto conserva sus
     proporciones, las verticales y el horizonte siguen rectos, sin zoom ni bordes negros. Se activa solo cuando la
     app conoce el lente; si el video ya viene corregido (p. ej. estabilizado con Gyroflow) activalo y ajustá el
     *campo de visión* (~100° para DJI O4 o GoPro estabilizados, ~75° para un celular).
   - **Montaje** (la línea de tiempo es el video final):
     - **Regla de arriba** (con la manija blanca): clic o arrastrar = mover el cursor.
     - **Clic en una toma** = seleccionarla entera · **arrastrar** = seleccionar un tramo (los bordes se pegan a los
       cortes y al cursor; con Alt no se pegan) · **asas amarillas** = ajustar la selección.
     - Sobre la selección aparece una barra con **Borrar**, **Duplicar**, **Copiar** y ✕.
     - **Zoom**: el deslizador 🔍, **Ver todo**, o Ctrl + rueda. **Desplazarse**: la rueda, o arrastrar el recuadro
       celeste de la barra de abajo (sus bordes también cambian el zoom).
     - **Cortar en el cursor** (S), **Pegar** en el cursor (Ctrl+V), **Deshacer / Rehacer** (Ctrl+Z / Ctrl+Shift+Z).
     - **+ Agregar del original**: abre la tira con el video original completo (en verde lo usado); arrastrás para
       elegir un tramo y **Insertar en el cursor** (para recuperar algo borrado o repetir un truco).
     - **Restaurar todo** vuelve al video entero.
     - **Regla en segundos**: la regla marca el tiempo del video final (12 s, 1:05…), cada parte muestra cuánto dura
       y arriba del video está el tiempo del cursor y el total.
     - **Transiciones**: **▦ Transiciones** abre el cuadro con *Corte*, *Fundido cruzado*, *Fundido a negro*,
       *Fundido a blanco* y *Barrido* (con vista animada) y la duración (0,25 a 2 s): eso es la transición general.
       Tocá el **rombo** de una unión para darle una propia (el rombo queda amarillo); *Usar la general* la saca y
       *Aplicar a todas las uniones* la copia a todas. Usa un poco del video que quedó afuera de cada parte, así el
       montaje no se acorta, y el audio también hace fundido. Los fundidos a negro y a blanco se ven en el editor;
       el cruzado y el barrido se ven en el render.
     - **Reversa**: **⇄ Reversa** en la barra de la selección (o la tecla R) da vuelta esa parte; **⇄ Reversa** en la
       barra del montaje da vuelta el clip entero. Las partes al revés se ven rayadas en naranja con ⇄, se reproducen
       al revés en el editor y salen al revés en el render (el audio también).
   - **Velocidad**: debajo de la línea de tiempo está la curva de velocidad (sigue al montaje: una toma duplicada
     puede ir en cámara lenta y la original a velocidad normal). Tocá la línea para poner un punto y
     arrastralo: abajo es cámara lenta (hasta 10 %), arriba más rápido (hasta 400 %). La app agrega anclas al 100 %
     a los costados para que la rampa sea solo en ese momento. Doble clic borra un punto. Al reproducir se ve el
     tiempo de la rampa; en el render los cuadros que faltan se generan con optical flow.
   - **Color**: elegí el espacio de la cámara (o *LUT de entrada* con el `.cube` del fabricante), y corregí *Todas
     las tomas* o *Solo esta toma* (las tomas con color propio se marcan en violeta en la línea de tiempo).
     **Balance auto** neutraliza el color del cuadro actual. *sin color* compara con el original.
     **Filtros**: en la pestaña Color, debajo de la vista vertical hay una tira de filtros (Vivo, Cálido, Frío, Cine,
     Hora dorada, Película, Dramático, Suave, Desaturado, Blanco y negro, y tus LUTs creativos) con miniaturas en vivo
     del cuadro actual, ya sobre el espacio de la cámara (D-Log, S-Log, LUT de entrada…): se prueba el look sin
     renderizar. Cada filtro cambia solo lo creativo; tu exposición y tu balance se mantienen.
5. **Exportar**: formato de archivo, resolución 1080 o 4K, optical flow, fps, cámara lenta, encoder y calidad →
   **Renderizar**. Los videos quedan en **Videos exportados**. Un trabajo en curso se puede **Pausar** y **Seguir**
   (la PC descansa y no se pierde nada). **Cuidar la temperatura**: *Seguro* (por defecto) frena desde unos 80 °C (8 °C
   debajo del umbral de la placa) y cuando la placa trabaja cerca de su límite de potencia, y si se pasa hace una
   **pausa para enfriar**: en una notebook lo que la apaga es el calor de todo el equipo (procesador + placa), no solo
   la GPU. *Rápido* frena solo cerca del límite de la GPU, sin mirar la potencia: va bien en una PC de escritorio
   bien ventilada, pero puede apagar una notebook. *Apagado* no frena. Avisa si
   la notebook está a batería. Cada parte terminada queda anotada en el registro (`logs/servidor.log`) con su
   velocidad, la temperatura y el tope; al terminar, el trabajo dice qué parte del tiempo frenó.
6. **Secuencia** (varios clips en un video): **🎞 Secuencia** arriba (o *+ Nueva secuencia* en el inicio).
   **Agregar clips** suma proyectos al final (el mismo puede ir más de una vez); arrastrá las tarjetas o usá ◀ ▶ para
   ordenarlas, **✎ Editar** abre el clip en el editor y ✕ lo saca. Entre dos clips hay un botón con la transición:
   tocalo para elegir una propia; si no, vale la **Transición general** de la derecha. Las transiciones solapan los
   clips (como en cualquier editor) y la **línea de tiempo** muestra cuánto dura cada uno y el total. **Renderizar
   secuencia** renderiza cada clip con su propia edición y las opciones de la secuencia (formato, 9:16 / 4:5 / 1:1 /
   16:9, 1080 o 4K, fps, calidad) y los une; los clips que no cambiaron desde el último render no se vuelven a
   hacer. Si son todos cortes y los clips coinciden en fps, se unen sin recodificar.

**Cerrar**: cerrar la ventana de Retimorph (o el botón **⏻** arriba a la derecha) apaga **todos** sus procesos,
también copias que hayan quedado abiertas, con sus FFmpeg. Si hay un render en curso pregunta antes; lo ya renderizado
queda y se retoma después. Retimorph abre una sola copia por instalación: si lo abrís de nuevo mientras renderiza,
espera a que conteste y abre otra ventana de la misma copia en vez de arrancar otra.
**Trabajos** (pestaña Exportar) muestra los renders reales, mirando el disco: los de esta ventana, los que esté
haciendo otra copia (con su avance y **Detener**), los que quedaron a medias en cualquier proyecto (**Retomar** /
**Descartar**) y un aviso con **Cerrar las otras copias** si hay más de una abierta. Un render no arranca si otra
copia ya está haciendo ese mismo render.
7. **Actualizar**: cuando hay una versión nueva aparece **⬆ Actualizar a …** arriba, con las novedades. *Actualizar
   ahora* la baja y la instala sola (instalador de Windows y app de Mac: se cierra y vuelve a abrir en la misma
   ventana; Pinokio: `git pull` y, en Windows, reiniciá desde Pinokio). Tocando el chip de la GPU (donde dice la
   versión) se busca a mano. Solo se lee `version.json` de la página de descargas; no se manda nada de la PC.

**Seguimiento**: el recorrido del recuadro se calcula como el de un camarógrafo, con toda la toma a la vista: sin
tirones (penaliza la aceleración), empieza a moverse antes si el sujeto va a salir del recuadro y llega
desacelerando a los bordes de la imagen. Si el sujeto sale de cuadro y vuelve, el recuadro se queda donde lo perdió
y recién al final va, suave, hacia donde reaparece (sin ir al centro ni alejarse con el zoom).

**Atajos**: espacio = reproducir/pausar · J / K / L = reproducir al revés / parar / reproducir · R = dar vuelta la selección · ← → = cuadro a cuadro (Shift = de a 10) · Inicio/Fin = corte anterior/siguiente ·
I / O = inicio/fin de la selección en el cursor · Supr = borrar · S = cortar · Ctrl+C / V / D = copiar / pegar / duplicar ·
Ctrl+Z = deshacer · + / − o Ctrl + rueda = zoom · Esc = quitar la selección. Doble clic en un deslizador de color o una rueda = volver a neutro.

## 3. Opciones de exportación

| Opción | Qué hace |
|---|---|
| H.264 8 bits (.mp4) | El más compatible (redes, celulares). |
| H.265 10 bits (.mp4) | Mejor para videos con color corregido o log: sin bandas en cielos y degradés. NVENC si la placa lo soporta, si no x265. |
| ProRes 422 HQ / 4444 (.mov) | Para seguir editando (Premiere, DaVinci, Final Cut). Archivos grandes, audio PCM. |
| Optical flow en cámaras lentas | Detecta las rampas hechas repitiendo cuadros y genera los intermedios con RIFE. |
| Curva de velocidad | Rampas de velocidad dibujadas en la línea de tiempo; RIFE genera los cuadros intermedios. Se exporta sin audio. |
| 60 / 120 fps | Genera cuadros intermedios para subir los fps (por ejemplo 30 → 60). |
| Cámara lenta x2 / x4 | Alarga todo el video generando cuadros intermedios (sin audio). |
| 4K · IA / Rápido | Real-ESRGAN sobre el recorte (más nítido) o escalado bicúbico. La IA se usa solo si hay que agrandar ~2x o más (de una fuente 4K a 4K vertical alcanza con bicúbico). |
| Aplicar el color | Desmarcado exporta sin la corrección de color (por ejemplo para hacer el color en otro programa). |

### Cómo se procesa cada cuadro
Para cada píxel de salida se calcula de qué punto del video original viene (recuadro → estirado → corrección de lente
→ rotación de estabilización fila por fila por el rolling shutter) y se muestrea **una sola vez** (bicúbico), con
la aberración cromática corregida por canal. El color se calcula píxel a píxel en la GPU en 32 bits (en CPU con un
LUT de 65³). Las fuentes de más de 8 bits se leen en 16 bits.

## 4. Giroscopio: detalles

- **Sincronización automática**: la app mide cómo gira la cámara mirando el video y lo compara con el giroscopio.
  Encuentra el desfase de tiempo (también para blackbox que empezó a grabar antes o después), la deriva del reloj en
  videos largos, el sesgo del sensor y **cómo está montado** el sensor respecto de la cámara (sirve con la cámara
  inclinada en el dron sin configurar nada). La calidad de la sincronización se ve en la pantalla.
- **Horizonte**: usa el acelerómetro promediado en algunos segundos. Si el archivo no tiene acelerómetro, nivela
  respecto de la posición promedio de la cámara.
- **Zoom**: con *Según el recuadro vertical* la estabilización puede ser más fuerte, porque solo importa que no se
  vean bordes dentro del recorte 9:16; donde haría falta más zoom que el máximo, la app suaviza menos en ese momento.

## 5. LUTs

Copiá tus `.cube` en la **Carpeta de LUTs** (menú de Pinokio) o subilos desde el panel de color. Sirven como
**LUT de entrada** (por ejemplo el LUT oficial de DJI para D-Log M, que no tiene fórmula pública) o como **LUT
creativo** (al final, con mezcla).

## 6. Estructura del proyecto

```
reencuadre-ia/
├── pinokio.js        ← menú de Pinokio
├── install.js        ← entorno Python 3.11 + PyTorch CUDA (torch.js) + descarga de modelos
├── start.js / update.js / reset.js / torch.js
├── requirements.txt
├── herramientas/armar_lentes.py   ← arma la base de lentes compacta desde gyroflow/lens_profiles
├── windows/          ← instalador de Windows (NSIS), instalar.cmd y el lanzador
├── .github/workflows/windows.yml  ← compila el instalador y lo publica en Releases
├── app/
│   ├── server.py              ← servidor local (FastAPI) y trabajos en segundo plano
│   ├── datos/lentes.json.gz   ← base de perfiles de lentes (CC0)
│   ├── motor/                 ← análisis, encuadre, tiempo, RIFE, Real-ESRGAN, render, secuencia, actualizar,
│   │                            giro (sincronización y estabilización), lente, geometria, color
│   └── web/                   ← editor (HTML + JS + WebGL, sin dependencias)
├── entrada/      ← poné acá tus videos            (no se sube a GitHub)
├── salidas/      ← videos exportados              (no se sube a GitHub)
├── proyectos/    ← análisis y ediciones           (no se sube a GitHub)
├── secuencias/   ← secuencias y sus clips ya renderizados (no se sube a GitHub)
├── carpetas.json ← carpetas de la biblioteca de clips   (no se sube a GitHub)
├── luts/         ← tus LUTs .cube                 (no se sube a GitHub)
└── modelos/      ← YOLO, RIFE y Real-ESRGAN       (no se sube a GitHub)
```

## 7. Problemas comunes

- **El render va lento**: mirá en `logs/servidor.log` la línea de cada parte: *regulando al N %* o muchas *pausas
  para enfriar* indican que frenó por temperatura (mejorá la ventilación: base con ventiladores, ambiente fresco; en
  una PC de escritorio podés usar *Cuidar la temperatura: Rápido*);
  *esperando al encoder N %* indica que el cuello de botella es la codificación (H.264/H.265 con la placa es lo más
  rápido; ProRes usa el procesador).
- **Dice "Sin GPU"**: en el menú, **Reset** y después **Instalar** de nuevo (reinstala PyTorch con CUDA).
- **DJI (O4 Pro, Avata, Osmo)**: guardan la orientación de la cámara como cuaterniones en lugar del giroscopio
  crudo; la app los usa igual (dice "Orientación de la cámara encontrada").
- **Mejor abrir por la carpeta de entrada o pegando la ruta** que subiendo desde el navegador: subir copia el
  archivo entero a la carpeta `entrada` (con videos de varios GB ocupa el doble).
- **Sincronización "mala"**: pasa con videos casi quietos o muy oscuros. Probá elegir el perfil de lente correcto y
  volver a sincronizar.
- **GoPro con HyperSmooth**: la app lee del archivo el modo del lente (Wide, SuperView, Linear…) y si la cámara ya
  estabilizó; en ese caso deja la estabilización con giroscopio apagada (sobre un video ya estabilizado lo movería de
  más) y elige el perfil de lente de ese modo.
- **GoPro en SuperView / HyperView**: el estirado digital de esos modos no se modela; elegí un perfil de la base
  hecho en ese modo o usá el lente genérico.
- **Video log que se ve lavado**: elegí el espacio de la cámara en el panel de color (o su LUT de entrada).
- **Un sujeto no aparece en la lista**: arrastrá el recuadro para encuadrarlo a mano o usá el modo *Fijo*.
- **Clip que quedó «analizando» para siempre** (se cortó la luz a mitad): desde 1.9.0 vuelve solo a su estado real
  al abrir la biblioteca; tocá Analizar de nuevo.
- **Optical flow**: por defecto RIFE 4.9. Con la variable `REENCUADRE_RIFE=rife426.pth` usa RIFE 4.26 (lo baja solo), pero en
  nuestras pruebas con drone, skate y moto no fue mejor en forma pareja y es más lento, así que no es el predeterminado.
- **Modelo de sujetos**: por defecto YOLO26m (ultralytics 8.4+, sin NMS; si la librería es más vieja usa YOLO11m). Con la variable `REENCUADRE_YOLO=yolo26l.pt` usa uno más preciso (más lento) y con `yolo26s.pt` uno más rápido.

## Licencias

El código de esta app es MIT. Usa [Ultralytics YOLO](https://github.com/ultralytics/ultralytics) (AGPL-3.0),
[RIFE / Practical-RIFE](https://github.com/hzwer/Practical-RIFE) (MIT),
[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause),
[telemetry-parser](https://github.com/AdrianEddy/telemetry-parser) (MIT / Apache-2.0) para leer el giroscopio,
la base de perfiles de lentes de [gyroflow/lens_profiles](https://github.com/gyroflow/lens_profiles) (CC0) y
[colour-science](https://www.colour-science.org/) (BSD-3-Clause). El ajuste del tone mapping de ACES es el de
Stephen Hill (MIT). La estabilización, la sincronización y la corrección de lente están escritas desde cero para
esta app (no usa ni incluye código de la aplicación Gyroflow).
