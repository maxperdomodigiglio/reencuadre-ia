# Retimorph

**ADVANCED VIDEO PROCESSING** · *Reframe. Reshape. Retiming.*
FPV · Estabilización por giroscopio · Optical flow · Color · Corrección de lente

Retimorph (anteriormente **Reencuadre IA**) es una aplicación local para **convertir videos horizontales a formato
vertical** siguiendo al sujeto. Incluye **estabilización por giroscopio**, **corrección de lente**, **corrección de
color**, **optical flow** para cámaras lentas fluidas y **escalado a 4K** mediante inteligencia artificial. Está
orientada a tomas de acción (skate, FPV, deportes), en las que el sujeto recorre todo el cuadro.

## Funciones principales

- **Seguimiento y reencuadre**: divide el video en tomas, reconoce a cada persona, tabla, bicicleta, vehículo o
  animal y genera un recuadro 9:16 (o 4:5, 1:1, 16:9) que lo sigue con movimiento suave y zoom dinámico.
- **Selección del sujeto**: en cada toma se elige a quién seguir (desde la lista o directamente sobre el video); el
  recuadro puede corregirse arrastrándolo y los tramos innecesarios pueden eliminarse.
- **Estabilización por giroscopio**: detecta automáticamente los datos de giroscopio de GoPro, DJI O4, Insta360,
  Sony y otras cámaras, o utiliza un archivo externo (blackbox de Betaflight `.bbl/.bfl`, `.gcsv`, `.csv`). Sincroniza
  los datos, nivela el horizonte, corrige el rolling shutter y aplica el zoom mínimo necesario para ocultar los bordes.
- **Lente**: corrección de ojo de pez con intensidad regulable, estiramiento de 4:3 a 16:9 sin deformar el centro,
  corrección de aberración cromática y de viñeteo. Utiliza el perfil incluido en el video o una base de unos 9800
  perfiles de lentes.
- **Color**: espacio de color de la cámara (D-Log, S-Log3, V-Log, Apple Log, LogC, HLG, o el LUT `.cube` del
  fabricante, como el de D-Log M de DJI); corrección global o por toma (exposición, temperatura, contraste,
  sombras y luces, saturación, ruedas lift/gamma/gain); LUT creativo; balance de blancos automático; histograma RGB y
  forma de onda.
- **Optical flow (RIFE)**: curva de velocidad sobre la línea de tiempo, reparación de cámaras lentas grabadas con
  cuadros repetidos, conversión a 60 o 120 fps y cámara lenta x2 o x4.
- **Escalado a 4K (Real-ESRGAN)** y exportación en **H.264**, **H.265 de 10 bits**, **ProRes 422 HQ** o
  **ProRes 4444**. Todo el procesamiento se realiza en coma flotante; las fuentes de 10 y 12 bits se leen en 16 bits.
- **Transiciones** entre las partes del montaje (corte, fundido cruzado, fundido a negro, fundido a blanco y barrido),
  con una transición general o una distinta en cada unión.
- **Reversa**: reproducción hacia atrás (J / K / L) e inversión de una parte o del clip completo en el render.
- **Secuencias**: varios clips consecutivos, con cortes o transiciones, exportados como un único video.
- **Gran angular vertical**: al exportar en un formato más angosto que el original (por ejemplo, 9:16 desde 16:9),
  la escena se aleja como con un lente más abierto y puede entrar todo el ancho del video, sin deformar el centro.
- **Idiomas**: el selector **ES / EN** de la barra superior cambia toda la interfaz, también desde el iPad.
- **Apariencia**: fondo oscuro o claro y siete colores de acento, elegidos desde el botón 🎨 de la barra superior.
- **Procesamiento local**: funciona en la computadora del usuario con una placa NVIDIA (CUDA y NVENC) o en una Mac con
  chip Apple. Ningún video se envía a servidores externos.

---

## 1. Instalación

### Instalador de Windows

El instalador **Retimorph-Windows.exe** se descarga desde la
[página de descargas](https://maxperdomodigiglio.github.io/reencuadre-ia-descargas/) (unos 12 MB; Windows 10 u 11 de
64 bits). Se instala para el usuario actual y no requiere permisos de administrador. Durante la instalación se
descargan Python, PyTorch (con CUDA si hay una placa NVIDIA; de lo contrario, la versión para procesador) y los
modelos: alrededor de 4 GB la primera vez. El progreso se muestra en una ventana de consola, que no debe cerrarse.

- Al finalizar, **Retimorph** aparece en el menú Inicio y en el escritorio. La aplicación se abre en una ventana
  propia y se cierra por completo al cerrar esa ventana.
- Los videos se guardan en **Documentos\Retimorph** (carpetas `entrada`, `salidas` y `luts`). Las instalaciones
  anteriores conservan **Documentos\Reencuadre IA**.
- Si la descarga de componentes falla, el instalador no crea los accesos para abrir la aplicación (apuntarían a un
  archivo inexistente). La opción **Reparar instalación** del menú Inicio, o **Modificar** en *Aplicaciones
  instaladas* de Windows, completa los componentes y crea esos accesos al terminar correctamente. Los archivos ya
  descargados no se vuelven a descargar.
- La carpeta de instalación debe ser nueva, estar vacía o corresponder a una instalación anterior de Retimorph. No se
  permite instalar en la raíz de un disco ni en carpetas del sistema o del usuario (Documentos, Escritorio, AppData,
  Archivos de programa). De este modo, el desinstalador solo elimina contenido creado por la aplicación y, además,
  verifica la carpeta antes de borrar.
- Las actualizaciones automáticas solo ejecutan instaladores descargados en la carpeta `actualizacion` de la
  aplicación cuya huella SHA-256 coincide con la publicada en la página de descargas. Los paquetes de PyTorch
  descargados durante la instalación se comparan con la huella publicada por download.pytorch.org.
- Como el instalador no está firmado digitalmente, Windows puede mostrar el aviso «Windows protegió su PC». Para
  continuar, seleccione *Más información* y luego *Ejecutar de todas formas*.
- La carpeta de videos puede cambiarse en `config.ini`, dentro de la carpeta de instalación (sección `[rutas]`,
  clave `datos`, con una ruta absoluta). Si la ruta indicada no puede utilizarse, la aplicación lo informa y usa la
  carpeta predeterminada.
- El instalador está hecho con NSIS (`windows/reencuadre-ia.nsi`). Se compila en Linux o Windows con
  `makensis -DVERSION=X.Y.Z -DUV=ruta/a/uv.exe windows/reencuadre-ia.nsi`. Si la versión no es exclusivamente
  numérica (por ejemplo, `1.11.0-beta`), debe indicarse además `-DVIVERSION=1.11.0.0`.

### Aplicación para Mac con chip Apple (M1 o posterior)

El archivo **Retimorph-Mac.zip** se descarga desde la misma
[página de descargas](https://maxperdomodigiglio.github.io/reencuadre-ia-descargas/). Descomprímalo, arrastre
**Retimorph** a la carpeta Aplicaciones (puede eliminar una versión anterior llamada *Reencuadre IA*) y ábralo.

- La primera vez se abre la Terminal y se descargan Python, PyTorch y los modelos (alrededor de 1,5 GB); al terminar,
  la aplicación se abre automáticamente. La herramienta de instalación `uv` se descarga en una versión fija y se
  verifica con su huella SHA-256 oficial antes de ejecutarse.
- Utiliza la **GPU del chip** (Metal/MPS) para el seguimiento, el optical flow y el escalado a 4K, y el **motor de
  video del chip** (VideoToolbox) para exportar H.264, H.265 de 10 bits y ProRes 422 HQ. El regulador de intensidad
  reduce la carga cuando macOS informa que el equipo está caliente.
- El editor se abre en una ventana de Chrome o en el navegador predeterminado; el servidor se detiene
  automáticamente tras 15 minutos sin uso.
- Los videos se guardan en **Películas/Retimorph** (carpetas `entrada`, `salidas` y `luts`); si ya existe
  **Películas/Reencuadre IA**, se sigue utilizando esa carpeta. La instalación se encuentra en
  `~/Library/Application Support/Reencuadre IA`; al eliminar la carpeta `env`, los componentes se reinstalan.
- Como la aplicación no está firmada por Apple, la primera vez macOS impide abrirla. Para permitirlo, vaya a
  **Ajustes del Sistema → Privacidad y seguridad** y seleccione **Abrir de todos modos** al final de la página.
- La aplicación se genera con `mac/armar_app.sh`; GitHub Actions la compila y la prueba en una Mac con cada versión.

### Pinokio

1. En Pinokio, abra **Discover** y seleccione **Download from URL**.
2. Pegue `https://github.com/maxperdomodigiglio/reencuadre-ia` y confirme la descarga.
3. En el menú de la aplicación, seleccione **Instalar** (descarga PyTorch con CUDA y los modelos, alrededor de 4 GB,
   entre 5 y 15 minutos), luego **Iniciar** y finalmente **Abrir Retimorph**.
4. Para actualizar, utilice **Actualizar (desde GitHub)** en el mismo menú. También se instalan las dependencias y
   los modelos nuevos.

Requisitos: Windows o Linux con placa **NVIDIA** (se recomienda una RTX). Sin placa NVIDIA la aplicación funciona,
pero el análisis, el optical flow y el escalado a 4K son considerablemente más lentos. FFmpeg está incluido (paquete
`imageio-ffmpeg`).

### Instalación manual

```
python -m venv env
env\Scripts\activate          (en macOS o Linux: source env/bin/activate)
pip install -r requirements.txt
pip install torch==2.7.0 torchvision==0.22.0 --index-url https://download.pytorch.org/whl/cu128
python app/server.py
```

### Uso desde el iPad o el teléfono (misma red)

Con la aplicación abierta en la computadora, seleccione **iPad** en la barra superior y active el acceso desde la
red. Se mostrará un código QR que debe escanearse con la cámara del dispositivo.

- Solo pueden conectarse dispositivos de la red local que dispongan de la clave incluida en el código QR. La clave
  queda guardada en el dispositivo; **Cambiar la clave** desconecta a todos los dispositivos. No es posible acceder
  desde internet.
- En Windows, la primera vez debe aceptarse el aviso del Firewall para Python. Si la red WiFi figura como pública,
  debe configurarse como privada.
- En el **iPad** se abre la versión completa.
- En el **iPhone** se abre la **versión Light**, diseñada para pantallas pequeñas: pestañas inferiores (Clips ·
  Trabajos · Videos), carga de videos desde el carrete con análisis automático, vista previa del encuadre en el
  formato elegido, exportación con las opciones básicas y descarga del video terminado al teléfono mediante
  **Guardar**. El render siempre se realiza en la computadora. El botón **Completa** abre el editor completo y
  **Light** vuelve a la versión reducida.

## 2. Uso

### 2.1 Biblioteca de clips

Es la pantalla de inicio (botón **Clips** de la barra superior).

- **Agregar videos**: permite subir varios archivos a la vez (también arrastrándolos sobre la pantalla), tomarlos de
  la **carpeta de entrada** o indicar una ruta. La ruta puede ser la de un video (`C:\Usuarios\nombre\Videos\toma.mov`)
  o la de una carpeta; en ese caso se agregan todos sus videos, sin copiarlos, en una carpeta de la biblioteca con el
  mismo nombre. Con la opción *Analizar al agregar*, cada video se analiza automáticamente (uno a continuación del
  otro, con la corrección automática) y la tarjeta muestra el progreso.
- **Vistas**: cuadrícula en tres tamaños (**S** compacto, **M** normal y **L** grande), cuyo número de columnas se
  ajusta al ancho de la ventana, o **lista** (☰) con duración, resolución, carpeta, estado y fecha. Los clips pueden
  ordenarse por fecha, nombre o duración, filtrarse por *Sin analizar* o *Analizados* y buscarse por nombre.
- **Carpetas y proyectos**: cada carpeta del panel izquierdo funciona como un proyecto que contiene sus clips **y sus
  secuencias**, que se muestran al desplegarla. Junto a cada carpeta se indican la cantidad de clips y, en amarillo,
  los pendientes de análisis. Las secuencias que no pertenecen a ninguna carpeta se agrupan en *Secuencias*. La
  secuencia abierta, o la última utilizada, se resalta en celeste y muestra el porcentaje si se está renderizando.
- **Organización**: los clips se mueven arrastrándolos a una carpeta (o a *Sin carpeta*), o se agregan al final de una
  secuencia arrastrándolos sobre ella. Las secuencias se arrastran a una carpeta, o a *Secuencias* para quitarlas de
  la carpeta.
- **Menú contextual**: el clic derecho (o el botón **⋯**) sobre un clip, una carpeta o una secuencia muestra las
  acciones disponibles: abrir, analizar, crear una secuencia, agregar a una secuencia, mover a una carpeta,
  renombrar, duplicar (secuencias), mostrar los clips de una secuencia y eliminar.
- **Selección múltiple**: el círculo de cada tarjeta (o Ctrl / Mayús + clic) permite seleccionar varios clips. La
  barra de selección ofrece **Crear secuencia** (con esos clips, en el orden visible, dentro de la carpeta abierta),
  agregar a una secuencia, mover, analizar o eliminar. Eliminar un clip borra su análisis y su edición, no el video
  original. La tecla Esc anula la selección. Un clic sobre la tarjeta abre el clip.

### 2.2 Corrección (antes del análisis)

La vista previa muestra un cuadro corregido, que puede compararse con el original.

- **Giroscopio y estabilización**: si el video contiene datos de giroscopio, se indica *Giroscopio encontrado*. En
  caso contrario, puede cargarse un archivo externo (blackbox, `.gcsv`, `.csv` o un video con giroscopio) mediante
  **Subir archivo de giroscopio**. La sincronización se realiza con **Sincronizar** o automáticamente al analizar.
  Parámetros: *Suavizado*, *Seguir giros rápidos* (reduce el suavizado en giros bruscos para no perder la escena),
  *Bloqueo de horizonte* (0–100 %), *Ajuste de rollo*, *Zoom máximo*, criterio de cálculo del zoom (según el recuadro
  vertical, el cuadro completo, fijo o sin zoom) y tiempo de lectura del sensor para el rolling shutter (tomado del
  perfil del lente cuando está disponible).
- **Lente**: perfil incluido en el video (DJI, GoPro), un perfil de la base (búsqueda por cámara y lente) o un perfil
  genérico definido por el campo de visión. *Corregir ojo de pez* va de 0 % (imagen original) a 100 % (rectilínea).
- **Relación de aspecto**: *Estirar 4:3 a 16:9*; con *Estirado no lineal* al 100 % el centro conserva sus
  proporciones y se estiran los bordes.
- **Aberración cromática y viñeteo**: corrección independiente de los canales rojo y azul (o **Auto**) y del viñeteo.

### 2.3 Análisis

El análisis aplica la corrección, genera la vista previa, separa las tomas, detecta cuadros repetidos y reconoce a
los sujetos. Si la corrección se modifica después, la aplicación indica que es necesario volver a analizar. Al
volver a analizar, el detector numera nuevamente a los sujetos; los que se eligieron manualmente se trasladan a la
nueva numeración según la posición que ocupaban en cada momento. Un cambio de sujeto que no puede trasladarse se
indica en la lista como *Sujeto que ya no está en el análisis* y no se aplica.

### 2.4 Editor

El editor ocupa toda la ventana y se organiza en cuatro zonas: la **barra superior**, el **área de visualización**
(el **original** y el **resultado**, uno junto al otro, con el mayor tamaño posible y siempre sincronizados), el
**inspector** a la derecha y el **montaje** en la parte inferior (línea de tiempo y curva de velocidad).

- **Ampliación**: el botón ⤢ (o las teclas **1** y **2**) amplía el original o el resultado; la otra vista se reduce a
  una miniatura sincronizada en una esquina. Esc, o ⤢ nuevamente, restablece la vista. El doble clic sobre el
  resultado también lo amplía.
- **Corregido y sin corregir**: cuando el clip tiene corrección de lente, estabilización o estiramiento, la vista
  previa ya la incluye y por eso se titula **Corregido**. El botón **Sin corregir** (o la tecla **C**) muestra el
  cuadro actual tal como salió de la cámara, para compararlo; se actualiza al moverse cuadro a cuadro y se desactiva
  al reproducir. No requiere una vista previa adicional.
- **Etapas**: una barra superior ordena el trabajo en siete pasos: **1 Clips · 2 Corrección · 3 Encuadre ·
  4 Deformación · 5 Montaje · 6 Color · 7 Exportar**. Se avanza con **Siguiente** y **Anterior**, o directamente con un
  clic en cualquier paso. Cada etapa muestra solo sus controles; los pasos 3 a 7 se habilitan una vez analizado el clip.
  El número resaltado en color indica que esa etapa ya tiene cambios en el clip. El paso *Exportar* muestra el progreso
  del render en curso.
- **Inspector**: contiene los controles de la etapa activa. Cada bloque se contrae desde su título y el botón **⟩**
  oculta el inspector para ampliar los videos. En *Montaje*, la línea de tiempo y la curva de velocidad ocupan todo el
  ancho; en las demás etapas solo se muestra la línea de tiempo.
- El montaje y la curva de velocidad también pueden contraerse (▾). En pantallas de poca altura, la curva de
  velocidad se muestra contraída al inicio.
- Al situar el puntero sobre un control se muestra una descripción de su función. Las explicaciones extensas se
  encuentran en los botones **Cómo se usa**, **Atajos** y **Qué hace**.
- En pantallas angostas (por ejemplo, un iPad en posición vertical) todas las zonas se disponen en una sola columna.

**Encuadre**

- **Modo por toma**: *Automático*, *Seguir sujeto*, *Centrado* o *Fijo*, con ajustes de zoom máximo, tamaño del
  sujeto, altura en el cuadro, suavidad y aire hacia adelante.
- **Aire hacia adelante**: el recuadro deja espacio delante del sujeto, en la dirección en que se desplaza, como lo
  haría un camarógrafo. La velocidad se calcula sobre la toma completa y suavizada, por lo que el desplazamiento no
  tiene retraso ni sacudidas; si el sujeto está quieto, el recuadro no se desplaza. El valor predeterminado es 60 %
  (hasta un 11 % del ancho del recuadro a velocidad alta); 0 % mantiene al sujeto centrado como en versiones
  anteriores. Las restricciones que impiden que el sujeto salga del recuadro siguen vigentes.
- **Sujetos**: un clic sobre un sujeto (en la lista o en el video) lo sigue desde ese momento; arrastrar el recuadro
  permite corregirlo manualmente. Si el detector pierde al sujeto elegido y lo reencuentra con otro número (algo
  habitual tras un giro, una ola o una oclusión breve), el seguimiento continúa con él sin necesidad de volver a
  elegirlo.
**Deformación**

- **Perspectiva del recuadro**: en un gran angular, los elementos cercanos al borde aparecen estirados en sentido
  horizontal, por lo que un sujeto seguido cerca del borde se deforma. La opción *Que el sujeto no se deforme* toma el
  recuadro de una versión del cuadro corregida en sentido horizontal (proyección conforme): el sujeto conserva sus
  proporciones y las verticales y el horizonte permanecen rectos, sin zoom ni bordes negros. Se activa
  automáticamente cuando se conoce el lente. Si el video ya fue corregido (por ejemplo, estabilizado con Gyroflow),
  debe activarse manualmente y ajustarse el *campo de visión* (aproximadamente 100° para DJI O4 o GoPro estabilizados
  y 75° para un teléfono).
- **Gran angular vertical**: cuando la salida es más angosta que el video (por ejemplo, 9:16 a partir de un video 16:9),
  la opción *Que entre casi todo el ancho del video* aleja la escena completa, como un lente más abierto: el centro
  conserva sus proporciones, el cielo y el piso se estiran progresivamente para llenar el alto y los costados se
  comprimen levemente. La *cantidad* regula el ancho abarcado: con el 73 % (valor inicial) entra alrededor del 80 % de un
  video 16:9 y con el 100 %, la totalidad. No aparecen bordes negros. Es compatible con la perspectiva del recuadro, con
  el seguimiento y con los modos fijo y centrado, y la vista previa del editor muestra el resultado. Reemplaza al *ojo de
  pez vertical* de la versión 1.12.0; las ediciones que lo utilizaban pasan a este modo.

- **Deformar con puntos**: la opción *Acomodar la imagen a mano* muestra sobre el resultado una red de puntos (3×3, 5×5,
  7×7 o 9×9). Al arrastrar un punto, la imagen lo acompaña de forma suave. Los puntos del borde se desplazan hacia
  afuera o a lo largo del borde, de modo que no aparecen zonas negras, y los puntos vecinos no pueden cruzarse. El doble
  clic devuelve un punto a su lugar; con Mayús el movimiento es más fino y las flechas del teclado lo desplazan de a
  poco. *Mover los dos lados a la vez* repite cada cambio en espejo. Cuatro controles generales (*curvatura*, *cielo y
  piso*, *costados* y *verticales*) resuelven los casos habituales y se combinan con los puntos. *Ver sin deformar*
  permite comparar mientras se mantiene presionado. La deformación es la misma durante todo el clip, se suma al gran
  angular y a la perspectiva, y no requiere volver a analizar.

**Montaje** (la línea de tiempo representa el video final)

- **Regla superior**: un clic o un arrastre mueve el cursor.
- **Selección**: un clic sobre una toma la selecciona completa; un arrastre selecciona un tramo (los bordes se ajustan
  a los cortes y al cursor, salvo que se mantenga presionada la tecla Alt); las asas amarillas modifican la selección.
- Sobre la selección se muestra una barra con **Borrar**, **Duplicar**, **Copiar**, **Reversa** y ✕.
- **Zoom y desplazamiento**: control deslizante, **Ver todo** o Ctrl + rueda para el zoom; la rueda o el recuadro
  celeste de la vista general para desplazarse (sus bordes también modifican el zoom).
- **Cortar** en el cursor (S), **Pegar** en el cursor (Ctrl+V), **Deshacer** y **Rehacer** (Ctrl+Z y Ctrl+Shift+Z).
- **Del original**: muestra el video original completo (en verde, lo ya utilizado) para seleccionar un tramo e
  **Insertarlo en el cursor**, por ejemplo para recuperar una parte eliminada o repetir una maniobra.
- **Restaurar todo** recupera el video completo.
- La regla indica el tiempo del video final; cada parte muestra su duración y la barra de controles indica la
  posición del cursor y la duración total.
- **Transiciones**: el cuadro de transiciones ofrece *Corte*, *Fundido cruzado*, *Fundido a negro*, *Fundido a blanco* y
  *Barrido* (con vista previa animada) y su duración (de 0,25 a 2 s); esa es la transición general. El **rombo** de
  cada unión permite asignarle una transición propia (el rombo se muestra en amarillo); *Usar la general* la elimina
  y *Aplicar a todas las uniones* la copia a todas. Las transiciones utilizan material situado fuera de cada parte,
  de modo que el montaje no se acorta, e incluyen un fundido de audio. Los fundidos a negro y a blanco se visualizan
  en el editor; el fundido cruzado y el barrido, en el render.
- **Reversa**: la opción de la barra de selección (o la tecla R) invierte esa parte; la de la barra del montaje
  invierte el clip completo. Las partes invertidas se muestran rayadas en naranja con el símbolo ⇄, se reproducen
  hacia atrás en el editor y se exportan invertidas, incluido el audio.

**Sugerencias para tomas de acción**

El botón **Sugerir** de la barra del montaje analiza la actividad de la cámara a lo largo del clip y propone:

- **Recortar el comienzo y el final quietos**: el tiempo previo al despegue o posterior al aterrizaje o a un choque,
  con medio segundo de margen.
- **Cámara lenta en los momentos de acción**: flips, giros bruscos o saltos, con una rampa corta de entrada y de
  salida y una velocidad a elegir (50 %, 33 % o 25 %).

La actividad se mide con el giroscopio sincronizado (promediado dentro de cada cuadro, lo que cancela la vibración de
los motores) o, si el clip no tiene giroscopio, con el movimiento de la imagen en la vista previa, sin contar los
cambios de toma. Los umbrales se calculan para cada clip, de modo que funcionan tanto en freestyle (flips de más de
800 °/s) como en tomas más tranquilas. El panel muestra la curva de actividad con las zonas detectadas; cada momento
puede previsualizarse antes de aplicar y todo se deshace con Ctrl+Z. La primera medición de un clip sin giroscopio
tarda algunos segundos; luego queda guardada. La cámara lenta agrega trabajo de optical flow al render.

**Velocidad**

La curva de velocidad acompaña al montaje (por ejemplo, una toma duplicada puede reproducirse en cámara lenta y la
original a velocidad normal). Un clic sobre la línea agrega un punto que puede arrastrarse: hacia abajo para cámara
lenta (hasta el 10 %) y hacia arriba para acelerar (hasta el 400 %). La aplicación agrega anclajes al 100 % a ambos
lados para limitar la rampa a ese momento. El doble clic elimina un punto. En el render, los cuadros faltantes se
generan con optical flow.

**Color**

Se selecciona el espacio de color de la cámara (o un *LUT de entrada* con el archivo `.cube` del fabricante) y se
corrigen *Todas las tomas* o *Solo esta toma* (las tomas con color propio se marcan en violeta en la línea de tiempo).
**Balance auto** neutraliza el color del cuadro actual y la opción *sin color* permite comparar con el original. La
sección **Filtros** presenta miniaturas en vivo del cuadro actual (Vivo, Cálido, Frío, Cine, Hora dorada, Película,
Dramático, Suave, Desaturado, Blanco y negro y los LUT creativos del usuario), calculadas sobre el espacio de la
cámara. Cada filtro modifica únicamente el aspecto creativo; la exposición y el balance se mantienen.

### 2.5 Exportación

Se definen el formato de archivo, la resolución (1080 o 4K), el optical flow, la cantidad de cuadros por segundo, la
cámara lenta, el encoder y la calidad, y se inicia el proceso con **Renderizar**. Los archivos resultantes aparecen en
**Videos exportados**. Un trabajo en curso puede **pausarse** y **reanudarse** sin pérdida de lo realizado.

**Cuidar la temperatura**:

- *Seguro* (predeterminado): reduce la carga a partir de unos 80 °C (8 °C por debajo del umbral de la placa) y cuando
  la placa trabaja cerca de su límite de potencia; si la temperatura se excede, realiza una **pausa de enfriamiento**.
  Además, los encoders que utilizan el procesador (ProRes, x264 y x265) se limitan a la mitad de los núcleos. En una
  notebook, el apagado suele deberse al calor del equipo completo (procesador y placa), no solo de la GPU; los
  encoders por hardware (NVENC y VideoToolbox) no se ven afectados.
- *Rápido*: reduce la carga solo cerca del límite de la GPU, sin considerar la potencia. Es adecuado para una PC de
  escritorio bien ventilada, pero puede provocar el apagado de una notebook.
- *Apagado*: no aplica ninguna reducción.

La aplicación advierte si la notebook funciona con batería. Cada parte terminada queda registrada en
`logs/servidor.log` con su velocidad, la temperatura y el límite aplicado; al finalizar, el trabajo informa la
proporción del tiempo en que se redujo la carga.

### 2.6 Secuencias

Se abren con **Secuencia** en la barra superior, desde el panel izquierdo de la biblioteca o con la opción **Crear
secuencia** sobre clips seleccionados.

- **Agregar clips** suma clips al final (un mismo clip puede incluirse más de una vez). Las tarjetas se reordenan
  arrastrándolas o con ◀ ▶; **Editar** abre el clip en el editor y ✕ lo quita de la secuencia.
- Entre dos clips hay un botón con la transición correspondiente, que permite asignar una propia; de lo contrario se
  aplica la **Transición general**. Las transiciones superponen los clips y la **línea de tiempo** muestra la
  duración de cada uno y la total.
- **Renderizar secuencia** procesa cada clip con su propia edición y las opciones de la secuencia (formato, relación
  de aspecto, 1080 o 4K, cuadros por segundo, calidad) y los une. Los clips sin cambios desde el último render no se
  vuelven a procesar. Si todas las uniones son cortes y los clips comparten la cantidad de cuadros por segundo, la
  unión se realiza sin recodificar.

### 2.7 Cierre y trabajos

Cerrar la ventana de Retimorph (o el botón **⏻** de la barra superior) detiene **todos** sus procesos, incluidas las
copias que hubieran quedado abiertas y sus procesos de FFmpeg. Si hay un render en curso, se solicita confirmación; lo
ya renderizado se conserva y puede reanudarse más adelante. Retimorph ejecuta una sola copia por instalación: si se
abre nuevamente mientras renderiza, espera la respuesta de la copia existente y abre otra ventana de esa misma copia.
Con varias ventanas abiertas, la aplicación se cierra al cerrar la última.

La sección **Trabajos** (etapa Exportar) muestra los renders reales a partir del estado del disco: los de la ventana
actual, los que esté realizando otra copia (con su progreso y **Detener**), los que quedaron incompletos en cualquier
proyecto (**Retomar** o **Descartar**) y un aviso con **Cerrar las otras copias** si hay más de una abierta. Un
render no se inicia si otra copia ya está procesando el mismo trabajo.

### 2.8 Actualización

Cuando hay una versión nueva, la barra superior muestra **Actualizar a …** con la lista de novedades. *Actualizar
ahora* descarga e instala la versión nueva de forma automática (con el instalador de Windows y la aplicación de Mac,
la aplicación se cierra y vuelve a abrirse en la misma ventana; en Pinokio se ejecuta `git pull` y, en Windows, debe
reiniciarse desde Pinokio). Un clic sobre el indicador de la GPU (donde figura la versión) inicia una búsqueda
manual. La aplicación solo consulta el archivo `version.json` de la página de descargas; no se envía ningún dato del
equipo.

### 2.9 Apariencia

El botón 🎨 de la barra superior permite elegir el **fondo** (oscuro o claro) y el **color de acento** de la interfaz
(verde, celeste, azul, violeta, rosa, naranja o ámbar). El acento se aplica a los botones principales, las pestañas,
los deslizadores, la línea de tiempo y la curva de velocidad. La elección se guarda en el equipo y se aplica también
al iPad y a la versión Light. Las marcas que se dibujan sobre el video (recuadro y sujetos) conservan colores de alto
contraste en ambos fondos.

### Seguimiento

La trayectoria del recuadro se calcula como la de un camarógrafo que conoce la toma completa: sin tirones (se
penaliza la aceleración), comienza a desplazarse antes de que el sujeto salga del recuadro y desacelera al llegar a los
bordes de la imagen. Si el sujeto sale del cuadro y regresa, el recuadro permanece donde lo perdió y solo al final se
desplaza suavemente hacia el punto de reaparición, sin volver al centro ni alejar el zoom.

Cuando el recuadro debe ir a buscar a un sujeto (otro sujeto, o el mismo que reaparece lejos de donde se lo perdió),
lo hace con un paneo de velocidad limitada (como máximo 1,3 anchos de recuadro por segundo) y no con un salto. En el
modo automático no se siguen las detecciones fugaces (menos de 0,6 s en toda la toma) ni los desvíos breves hacia otro
sujeto alejado (menos de 2,5 s antes de volver al anterior). Si el sujeto es más ancho que el recuadro (por ejemplo, un
surfista con la tabla en formato vertical), el recuadro muestra la parte que indica el seguimiento en lugar de
centrarse a la fuerza en el conjunto, que cambia cada vez que una de sus partes deja de detectarse.

### Atajos de teclado

| Tecla | Acción |
|---|---|
| Espacio | Reproducir o pausar |
| J / K / L | Reproducir hacia atrás / detener / reproducir |
| ← / → | Cuadro anterior o siguiente (con Mayús, de a 10) |
| Inicio / Fin | Corte anterior o siguiente |
| 1 / 2 | Ampliar el original o el resultado |
| C | Ver el cuadro actual sin corregir |
| I / O | Inicio o fin de la selección en el cursor |
| S | Cortar en el cursor |
| R | Invertir la selección |
| Supr | Eliminar la selección |
| Ctrl+C / Ctrl+V / Ctrl+D | Copiar / pegar / duplicar |
| Ctrl+Z / Ctrl+Shift+Z | Deshacer / rehacer |
| + / − o Ctrl + rueda | Zoom de la línea de tiempo |
| Esc | Quitar la selección o restablecer la vista ampliada |

El doble clic sobre un control deslizante de color o una rueda restablece su valor neutro.

## 3. Opciones de exportación

| Opción | Descripción |
|---|---|
| H.264 8 bits (.mp4) | Máxima compatibilidad (redes sociales, teléfonos). |
| H.265 10 bits (.mp4) | Recomendado para material con corrección de color o grabado en log: evita las bandas en cielos y degradados. Utiliza NVENC si la placa lo admite; de lo contrario, x265. |
| ProRes 422 HQ / 4444 (.mov) | Para continuar la edición en Premiere, DaVinci Resolve o Final Cut. Archivos de gran tamaño, audio PCM. |
| Optical flow en cámaras lentas | Detecta las rampas grabadas con cuadros repetidos y genera los cuadros intermedios con RIFE. |
| Curva de velocidad | Rampas de velocidad definidas en la línea de tiempo; RIFE genera los cuadros intermedios. Se exporta sin audio. |
| 60 / 120 fps | Genera cuadros intermedios para aumentar la frecuencia de cuadros (por ejemplo, de 30 a 60). |
| Cámara lenta x2 / x4 | Prolonga todo el video generando cuadros intermedios (sin audio). |
| 4K · IA / Rápido | Real-ESRGAN sobre el recorte (mayor nitidez) o escalado bicúbico. La IA se utiliza solo cuando la ampliación es de aproximadamente 2x o más (de una fuente 4K a 4K vertical alcanza con el escalado bicúbico). |
| Aplicar el color | Si se desactiva, se exporta sin la corrección de color (por ejemplo, para realizarla en otro programa). |

### Procesamiento de cada cuadro

Para cada píxel de salida se calcula su punto de origen en el video original (recuadro → estiramiento → corrección de
lente → rotación de estabilización fila por fila según el rolling shutter) y se muestrea **una sola vez** (bicúbico),
con la aberración cromática corregida por canal. El color se calcula píxel a píxel en la GPU con 32 bits (en el
procesador, mediante un LUT de 65³). Las fuentes de más de 8 bits se leen en 16 bits.

## 4. Giroscopio

- **Sincronización automática**: la aplicación estima la rotación de la cámara a partir de la imagen y la compara con
  el giroscopio. Determina el desfase temporal (también cuando el blackbox comenzó a grabar antes o después), la
  deriva del reloj en videos largos, el sesgo del sensor y la **orientación de montaje** del sensor respecto de la
  cámara (útil con la cámara inclinada en el dron, sin configuración adicional). La calidad de la sincronización se
  muestra en pantalla.
- **Horizonte**: se utiliza el acelerómetro promediado durante algunos segundos. Si el archivo no incluye
  acelerómetro, la nivelación se realiza respecto de la posición promedio de la cámara.
- **Zoom**: con *Según el recuadro vertical*, la estabilización puede ser más intensa, ya que solo se requiere que no
  aparezcan bordes dentro del recorte vertical; donde se necesitaría un zoom superior al máximo, la aplicación reduce
  el suavizado en ese momento.

## 5. LUT

Los archivos `.cube` se copian en la **carpeta de LUTs** (menú de Pinokio o carpeta `luts` de los videos) o se cargan
desde el panel de color. Pueden utilizarse como **LUT de entrada** (por ejemplo, el LUT oficial de DJI para D-Log M,
cuya fórmula no es pública) o como **LUT creativo** (al final de la cadena, con mezcla regulable).

## 6. Estructura del proyecto

```
reencuadre-ia/
├── pinokio.js        ← menú de Pinokio
├── install.js        ← entorno Python 3.11 + PyTorch CUDA (torch.js) + descarga de modelos
├── start.js / update.js / reset.js / torch.js
├── requirements.txt
├── herramientas/     ← base de lentes (armar_lentes.py) y version.json de la página de descargas
├── windows/          ← instalador de Windows (NSIS), instalar.cmd y el lanzador
├── mac/              ← armado de la aplicación para Mac
├── .github/workflows/ ← compilación y prueba de los instaladores
├── app/
│   ├── server.py              ← servidor local (FastAPI) y trabajos en segundo plano
│   ├── datos/lentes.json.gz   ← base de perfiles de lentes (CC0)
│   ├── motor/                 ← análisis, encuadre, tiempo, RIFE, Real-ESRGAN, render, secuencia, actualización,
│   │                            giroscopio (sincronización y estabilización), lente, geometría y color
│   └── web/                   ← editor (HTML + JS + WebGL, sin dependencias) y versión Light (movil.html)
├── entrada/      ← videos de entrada                       (excluido del repositorio)
├── salidas/      ← videos exportados                       (excluido del repositorio)
├── proyectos/    ← análisis y ediciones                    (excluido del repositorio)
├── secuencias/   ← secuencias y sus clips renderizados     (excluido del repositorio)
├── carpetas.json ← carpetas de la biblioteca de clips      (excluido del repositorio)
├── luts/         ← archivos LUT .cube                      (excluido del repositorio)
└── modelos/      ← YOLO, RIFE y Real-ESRGAN                (excluido del repositorio)
```

### Publicación

La compilación genera archivos con la versión en el nombre (`Retimorph-Setup-X.Y.Z.exe`, `Retimorph-Mac-X.Y.Z.zip`;
los flujos de GitHub Actions generan además `Retimorph-Mac-X.Y.Z.dmg` para Releases). En la página de descargas se
publican copias con nombre fijo, `Retimorph-Windows.exe` y `Retimorph-Mac.zip`, para que los enlaces no cambien entre
versiones. `herramientas/version_json.py` calcula las huellas SHA-256 de esas copias y genera `version.json`, que es
el archivo que consulta la aplicación para actualizarse.

## 7. Solución de problemas

- **El render es lento**: en `logs/servidor.log`, la línea de cada parte indica el motivo. *regulando al N %* o
  numerosas *pausas para enfriar* señalan una reducción por temperatura (conviene mejorar la ventilación, por ejemplo
  con una base refrigerante; en una PC de escritorio puede utilizarse *Cuidar la temperatura: Rápido*). *esperando al
  encoder N %* indica que el límite está en la codificación (H.264 y H.265 con la placa son las opciones más rápidas;
  ProRes utiliza el procesador).
- **Se indica "Sin GPU"**: en Pinokio, utilice **Reset** y luego **Instalar** (reinstala PyTorch con CUDA). Con el
  instalador de Windows, utilice **Reparar instalación** y verifique que el controlador de NVIDIA esté actualizado.
- **DJI (O4 Pro, Avata, Osmo)**: estas cámaras guardan la orientación como cuaterniones en lugar del giroscopio sin
  procesar; la aplicación los utiliza igualmente (indica "Orientación de la cámara encontrada").
- **Videos de gran tamaño**: es preferible agregarlos desde la carpeta de entrada o indicando su ruta. Al subirlos
  desde el navegador se copia el archivo completo a la carpeta `entrada`, lo que duplica el espacio ocupado.
- **Sincronización deficiente**: ocurre con videos casi estáticos o muy oscuros. Seleccione el perfil de lente
  correcto y vuelva a sincronizar.
- **GoPro con HyperSmooth**: la aplicación lee del archivo el modo del lente (Wide, SuperView, Linear, etc.) y si la
  cámara ya estabilizó la imagen; en ese caso desactiva la estabilización por giroscopio (sobre un video ya
  estabilizado produciría un movimiento excesivo) y selecciona el perfil de lente correspondiente.
- **GoPro en SuperView / HyperView**: el estiramiento digital de esos modos no está modelado; seleccione un perfil de
  la base creado en ese modo o utilice el lente genérico.
- **Video en log con aspecto lavado**: seleccione el espacio de color de la cámara en el panel de color (o su LUT de
  entrada).
- **Un sujeto no aparece en la lista**: arrastre el recuadro para encuadrarlo manualmente o utilice el modo *Fijo*.
- **Un clip permanece en estado «analizando»** (por ejemplo, tras un corte de energía): desde la versión 1.9.0 vuelve
  automáticamente a su estado real al abrir la biblioteca; puede analizarse nuevamente.
- **La aplicación no encuentra un puerto libre**: Retimorph utiliza un puerto local entre 7870 y 7929. Si todos están
  ocupados, se muestra un aviso; cierre los programas que los utilicen o reinicie el equipo.
- **Optical flow**: por defecto se utiliza RIFE 4.9. Con la variable de entorno `REENCUADRE_RIFE=rife426.pth` se
  utiliza RIFE 4.26 (se descarga automáticamente); en las pruebas realizadas con tomas de dron, skate y motocicleta no
  mejoró de forma consistente y es más lento, por lo que no es la opción predeterminada.
- **Modelo de sujetos**: por defecto se utiliza YOLO26m (ultralytics 8.4 o posterior, sin NMS; con versiones
  anteriores de la biblioteca se utiliza YOLO11m). Con la variable `REENCUADRE_YOLO=yolo26l.pt` se utiliza un modelo
  más preciso (más lento) y con `yolo26s.pt`, uno más rápido.

## Licencias

El código de esta aplicación se distribuye bajo licencia MIT. Utiliza [Ultralytics YOLO](https://github.com/ultralytics/ultralytics)
(AGPL-3.0), [RIFE / Practical-RIFE](https://github.com/hzwer/Practical-RIFE) (MIT),
[Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause),
[telemetry-parser](https://github.com/AdrianEddy/telemetry-parser) (MIT / Apache-2.0) para la lectura del giroscopio,
la base de perfiles de lentes de [gyroflow/lens_profiles](https://github.com/gyroflow/lens_profiles) (CC0) y
[colour-science](https://www.colour-science.org/) (BSD-3-Clause). El ajuste del tone mapping ACES corresponde al de
Stephen Hill (MIT). La estabilización, la sincronización y la corrección de lente fueron desarrolladas íntegramente
para esta aplicación y no utilizan ni incluyen código de la aplicación Gyroflow.
