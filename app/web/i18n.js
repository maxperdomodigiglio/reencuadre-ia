'use strict';
/* Idioma de la interfaz: español (el original) o inglés.
   La interfaz está escrita en español. En inglés, este archivo traduce en el lugar los textos y los atributos
   (title, placeholder, aria-label, alt) del DOM, también los que la app agrega o cambia después (MutationObserver),
   los avisos del servidor (progreso de los trabajos, errores) y los textos que se dibujan en los canvas (T()).
   Volver a español restaura los textos originales. La elección se guarda en el servidor (preferencias.json), así que
   vale también desde el iPad, y en el navegador para que la página arranque ya en el idioma elegido. */
const I18N = (() => {
  // ---------------------------------------------------------------- textos fijos (español normalizado -> inglés)
  const D = {
    // barra y diálogo del iPad
    'Proyecto': 'Project', 'Proyectos': 'Projects', '— Proyectos —': '— Projects —',
    'Borrar este proyecto (no borra tu video original)': 'Delete this project (your original video is not deleted)',
    'Lente, giroscopio y relación de aspecto': 'Lens, gyro and aspect ratio',
    '⚙ Corrección': '⚙ Correction', '+ Abrir video': '+ Open video',
    'Abrir el programa desde el iPad o el celular, dentro de tu red': 'Open the app from an iPad or phone on your network',
    'Idioma / Language': 'Language / Idioma',
    'Apariencia: fondo claro u oscuro y color de acento': 'Appearance: light or dark background and accent color',
    'Apariencia': 'Appearance', 'Fondo': 'Background', '☾ Oscuro': '☾ Dark', '☀ Claro': '☀ Light', 'Color de acento': 'Accent color',
    'Verde': 'Green', 'Celeste': 'Sky blue', 'Violeta': 'Violet', 'Rosa': 'Pink', 'Naranja': 'Orange', 'Ámbar': 'Amber',
    'Se guarda en este equipo y vale también desde el iPad.': 'Saved on this computer; it also applies from the iPad.',
    'Abrir desde el iPad o el celular': 'Open from an iPad or phone',
    'Mientras el programa esté abierto en esta PC, lo podés usar desde otro dispositivo conectado a la misma red (el mismo WiFi). Todo pasa dentro de tu red: desde internet no se puede entrar.':
      'While the app is open on this computer, you can use it from another device on the same network (the same WiFi). Everything stays inside your network: it cannot be reached from the internet.',
    'Permitir el acceso desde otros dispositivos de esta red': 'Allow access from other devices on this network',
    'Código QR para abrir el programa': 'QR code to open the app',
    'Escaneá el código con la': 'Scan the code with the', 'cámara del iPad': 'iPad camera',
    'y tocá el enlace. Queda guardado: la próxima vez entrás directo con': 'and tap the link. It is remembered: next time go straight to',
    'El código trae una clave: alguien más en tu WiFi sin el código no puede entrar.': 'The code carries a key: someone else on your WiFi without the code cannot get in.',
    'Cambiar la clave': 'Change the key',
    '(los dispositivos ya conectados tienen que escanear de nuevo).': '(devices already connected will have to scan again).',
    '¿No carga? En Windows, cuando aparezca el aviso del Firewall para Python, tocá': "Doesn't load? On Windows, when the Firewall prompt for Python appears, choose",
    'Permitir': 'Allow', '. Si tu WiFi figura como red': '. If your WiFi is set as a', 'pública': 'public',
    ', cambiala a': ' network, change it to', 'privada': 'private',
    '(Configuración → Red e Internet → WiFi → tu red).': '(Settings → Network & Internet → WiFi → your network).',
    'Cerrar': 'Close', 'activo': 'on',
    'Clave nueva: escaneá el código otra vez desde el iPad': 'New key: scan the code again from the iPad',

    // inicio
    'Optical flow, seguimiento, estabilización y color': 'Optical flow, tracking, stabilization and color',
    'Abrí un video: si trae giroscopio (GoPro, DJI O4…) la app lo detecta para estabilizar; también podés sumar un blackbox. Corregís el lente, separa las tomas, reconoce a los sujetos, elegís a quién seguir, hacés el color y renderizás en 9:16 (o 4:5, 1:1) con cámaras lentas suaves, en 4K y hasta ProRes.':
      'Open a video: if it carries gyro data (GoPro, DJI O4…) the app detects it to stabilize; you can also add a blackbox log. Correct the lens, the app splits the shots and recognizes the subjects, you pick who to follow, grade the color and render in 9:16 (or 4:5, 1:1) with smooth slow motion, in 4K and up to ProRes.',
    'Videos en la carpeta': 'Videos in the folder',
    'Copiá tus videos ahí (en Pinokio: menú': 'Copy your videos there (in Pinokio: menu', ') y aparecen acá.': ') and they show up here.',
    'No hay videos en la carpeta de entrada.': 'There are no videos in the input folder.',
    'O pegá la ruta del archivo': 'Or paste the file path', 'Ruta del video': 'Video path', 'Abrir': 'Open',
    'O subilo desde el navegador': 'Or upload it from the browser',
    'Soltá un video acá o tocá para elegir': 'Drop a video here or tap to choose',
    'Falló la subida': 'Upload failed',

    // corrección
    'Vista previa de la corrección': 'Correction preview', 'Calculando…': 'Calculating…', 'Vista': 'View',
    'Corregido': 'Corrected', 'Original': 'Original', 'Momento del video': 'Video position',
    'Corrección aplicada en cada momento:': 'Correction applied over time:', 'cabeceo': 'pitch', 'guiñada': 'yaw',
    'rollo': 'roll', '(línea punteada)': '(dotted line)', 'Cancelar': 'Cancel', 'Analizar video': 'Analyze video',
    'Volver a analizar con esta corrección': 'Analyze again with this correction', 'Volver al editor': 'Back to the editor',
    'Cambiaste la corrección desde el último análisis: para usarla hay que volver a analizar (la edición de tomas y recortes se mantiene).':
      'You changed the correction since the last analysis: analyze again to use it (your shot and cut edits are kept).',
    'El análisis aplica esta corrección, crea la vista previa, separa las tomas, detecta cuadros repetidos y reconoce a cada sujeto. Con GPU tarda más o menos lo que dura el video.':
      'The analysis applies this correction, creates the preview, splits the shots, detects repeated frames and recognizes every subject. With a GPU it takes about as long as the video.',
    'Giroscopio y estabilización': 'Gyro and stabilization', 'Subir archivo de giroscopio': 'Upload gyro file',
    'Quitar archivo': 'Remove file',
    'Blackbox (.bbl/.bfl), .gcsv, .csv o un video con giroscopio. Si tu cámara lo guarda dentro del MP4 (GoPro, DJI O4, Insta360) ya lo detecta solo.':
      'Blackbox (.bbl/.bfl), .gcsv, .csv or a video with gyro data. If your camera stores it inside the MP4 (GoPro, DJI O4, Insta360) it is detected automatically.',
    'Estabilizar con el giroscopio': 'Stabilize with the gyro', 'Sincronizar': 'Sync', 'Suavizado': 'Smoothing',
    'Seguir giros rápidos': 'Follow fast turns', 'Bloqueo de horizonte': 'Horizon lock', 'Ajuste de rollo': 'Roll adjustment',
    'Zoom máximo': 'Max zoom', 'Suavidad del zoom': 'Zoom smoothness', 'Zoom para que no se vean bordes': 'Zoom to hide the borders',
    'Según el recuadro vertical (más estabilidad)': 'Based on the vertical crop (more stability)',
    'Automático (cuadro completo)': 'Automatic (full frame)', 'Fijo (el máximo del clip)': 'Fixed (the clip maximum)',
    'Sin zoom (pueden verse bordes)': 'No zoom (borders may show)', 'Rolling shutter (lectura del sensor, ms)': 'Rolling shutter (sensor readout, ms)',
    'del perfil': 'from profile', 'sin dato (0 = no corrige)': 'no data (0 = no correction)',
    'Lente': 'Lens', 'Perfil': 'Profile', 'Sin perfil': 'No profile', 'El que trae el video': 'The one in the video',
    'El que trae el video (este no trae)': 'The one in the video (this one has none)',
    'Base de perfiles (Gyroflow, 9800 lentes)': 'Profile database (Gyroflow, 9800 lenses)',
    'Genérico (elegís el campo de visión)': 'Generic (you choose the field of view)',
    'Buscar: GoPro HERO12 Wide, DJI O4, Caddx…': 'Search: GoPro HERO12 Wide, DJI O4, Caddx…', 'Buscar lente': 'Search lens',
    'Tipo': 'Type', 'Ojo de pez': 'Fisheye', 'Rectilíneo (normal)': 'Rectilinear (normal)',
    'Campo de visión horizontal': 'Horizontal field of view', 'Corregir ojo de pez': 'Fisheye correction', 'Zoom del lente': 'Lens zoom',
    'Ajustar para que no queden bordes': 'Fit so no borders remain', 'Relación de aspecto': 'Aspect ratio', 'Estirar 4:3 a 16:9': 'Stretch 4:3 to 16:9',
    'Estirado no lineal (centro sin deformar)': 'Non-linear stretch (undistorted center)', 'El video ya es 16:9 o más ancho.': 'The video is already 16:9 or wider.',
    'Aberración cromática y viñeteo': 'Chromatic aberration and vignetting', 'Auto': 'Auto', 'Rojo': 'Red', 'Azul': 'Blue', 'Viñeteo': 'Vignetting',
    'Sin perfil: el lente no se corrige.': 'No profile: the lens is not corrected.', 'oficial': 'official', '(oficial)': '(official)',
    'No encontré perfiles con esa búsqueda.': 'No profiles match that search.',
    'Giroscopio encontrado': 'Gyro data found', 'Orientación de la cámara encontrada (cuaterniones)': 'Camera orientation found (quaternions)',
    '(dentro del video)': '(inside the video)', 'con la vertical de la cámara (horizonte real)': 'with the camera vertical (true horizon)',
    'con acelerómetro (horizonte real)': 'with accelerometer (true horizon)',
    'sin acelerómetro: el horizonte se nivela respecto del promedio': 'no accelerometer: the horizon is leveled against the average',
    'Por eso la estabilización con el giroscopio viene apagada: sobre un video ya estabilizado, el giroscopio lo movería de más. Activala solo si grabaste sin la estabilización de la cámara.':
      "That's why gyro stabilization starts off: on an already stabilized video the gyro would over-correct it. Turn it on only if you recorded without the camera's stabilization.",
    'Modo del lente anotado por la cámara:': 'Lens mode recorded by the camera:',
    'Este video no trae giroscopio.': 'This video has no gyro data.',
    'Si tenés el blackbox o el archivo del giroscopio, subilo.': 'If you have the blackbox or gyro file, upload it.',
    'Sin sincronizar (se hace solo al analizar)': 'Not synced (done automatically when analyzing)',
    'Giroscopio cargado: tocá Sincronizar (o analizá directamente)': 'Gyro loaded: tap Sync (or just analyze)',
    'Sincronizando: midiendo el movimiento del video…': 'Syncing: measuring the motion in the video…',
    'Midiendo la aberración…': 'Measuring the aberration…',

    // editor
    'La corrección cambió desde el análisis: el render usa la del análisis.': 'The correction changed since the analysis: the render uses the analyzed one.',
    'Ir a corrección': 'Go to correction',
    'Video: tocá un sujeto para seguirlo desde ese momento, o arrastrá el recuadro para corregirlo': 'Video: tap a subject to follow it from that moment, or drag the crop to correct it',
    'Inicio de la toma (Inicio)': 'Start of the shot (Home)', 'Cuadro anterior (←)': 'Previous frame (←)', 'Reproducir (espacio)': 'Play (space)',
    'Cuadro siguiente (→)': 'Next frame (→)', 'Toma siguiente (Fin)': 'Next shot (End)', 'sujetos': 'subjects', 'sonido': 'sound', 'sin color': 'no color',
    'Tocá a alguien = seguirlo desde acá · arrastrá el recuadro = corregir': 'Tap someone = follow from here · drag the crop = correct',
    'Cortar en el cursor (S)': 'Split at the playhead (S)', '✂ Cortar en el cursor': '✂ Split at playhead',
    'Pegar lo copiado en el cursor (Ctrl+V)': 'Paste at the playhead (Ctrl+V)', 'Pegar': 'Paste', 'Deshacer (Ctrl+Z)': 'Undo (Ctrl+Z)',
    '↶ Deshacer': '↶ Undo', 'Rehacer (Ctrl+Shift+Z)': 'Redo (Ctrl+Shift+Z)',
    'Zoom de la línea de tiempo (también Ctrl + rueda)': 'Timeline zoom (also Ctrl + wheel)', 'Zoom de la línea de tiempo': 'Timeline zoom',
    'Ver todo el montaje': 'Show the whole edit', 'Ver todo': 'Fit all',
    'Transición en cada unión del montaje (se ve completa en el render)': 'Transition at every cut of the edit (fully visible in the render)',
    'Transición': 'Transition', 'Corte': 'Cut', 'Fundido cruzado': 'Cross dissolve', 'Fundido a negro': 'Dip to black',
    'Fundido a blanco': 'Dip to white', 'Barrido': 'Wipe', 'Duración de la transición': 'Transition length', 'se ve en el render': 'shown in the render',
    'Elegir un tramo del video original y agregarlo': 'Pick a range of the original video and add it', '+ Agregar del original': '+ Add from original',
    'Volver al video original completo': 'Back to the full original video', 'Restaurar todo': 'Restore all',
    'Original completo (en verde lo que ya está en el montaje). Arrastrá para elegir un tramo y tocá': 'Full original (green = already in the edit). Drag to pick a range and tap',
    'Insertar': 'Insert', ': se agrega donde está el cursor.': ': it is added at the playhead.', 'Video original completo': 'Full original video',
    'Insertar en el cursor': 'Insert at playhead',
    'Tocá una toma o arrastrá sobre el montaje para seleccionar un tramo y borrarlo, duplicarlo o copiarlo.': 'Tap a shot or drag over the edit to select a range and delete, duplicate or copy it.',
    'Montaje: regla de arriba = mover el cursor; abajo: clic = seleccionar la toma, arrastrar = seleccionar un tramo': 'Edit: top ruler = move the playhead; below: click = select the shot, drag = select a range',
    'Borrar la selección (Supr)': 'Delete the selection (Del)', '🗑 Borrar': '🗑 Delete', 'Duplicar a continuación (Ctrl+D)': 'Duplicate right after (Ctrl+D)',
    'Duplicar': 'Duplicate', 'Copiar (Ctrl+C)': 'Copy (Ctrl+C)', 'Copiar': 'Copy', 'Quitar la selección (Esc)': 'Clear the selection (Esc)',
    'Vista general del montaje: arrastrá el recuadro para moverte, sus bordes para el zoom': 'Edit overview: drag the box to move, its edges to zoom',
    'Velocidad': 'Speed',
    'Tocá la línea para poner un punto y arrastralo: arriba más rápido, abajo cámara lenta (con optical flow). Doble clic borra el punto.':
      'Tap the line to add a point and drag it: up = faster, down = slow motion (with optical flow). Double-click removes the point.',
    'Forma de las rampas': 'Ramp shape', 'Rampas suaves': 'Smooth ramps', 'Rampas lineales': 'Linear ramps', 'Restablecer': 'Reset',
    'Curva de velocidad': 'Speed curve', 'Velocidad normal en todo el video': 'Normal speed for the whole video',
    '(con curva de velocidad se exporta sin audio)': '(with a speed curve the export has no audio)',
    'Vista vertical': 'Vertical view', 'Este cuadro no está en el montaje': 'This frame is not in the edit', 'Formato': 'Format', 'Medidor': 'Scope',
    'Sin medidor': 'No scope', 'Histograma': 'Histogram', 'Forma de onda': 'Waveform', 'Forma de onda de luminancia': 'Luma waveform',
    'Filtros · tocá uno para aplicarlo (se ven sobre el espacio de la cámara elegido: D-Log, S-Log…)': 'Filters · tap one to apply it (previewed on the chosen camera space: D-Log, S-Log…)',
    'Controles': 'Controls', 'Encuadre': 'Framing', 'Color': 'Color', 'Exportar': 'Export', 'Toma': 'Shot', 'Modo de encuadre': 'Framing mode',
    'Automático': 'Automatic', 'Seguir sujeto': 'Follow subject', 'Centrado': 'Centered', 'Fijo': 'Fixed', 'Usar el recuadro de este momento': 'Use the crop at this moment',
    'Sujetos en esta toma (tocá uno para seguirlo toda la toma):': 'Subjects in this shot (tap one to follow it the whole shot):', 'incluir vehículos': 'include vehicles',
    'Tamaño del sujeto': 'Subject size', 'Altura en el cuadro': 'Height in frame', 'Suavidad': 'Smoothness', 'Cambios dentro de la toma:': 'Changes within the shot:',
    'No se reconocieron sujetos en esta toma.': 'No subjects were recognized in this shot.', 'desde acá': 'from here',
    'Seguir desde el momento actual': 'Follow from the current moment', 'Volver a automático': 'Back to automatic', 'Recuadro corregido a mano': 'Crop corrected by hand', 'Sujeto que ya no está en el análisis (no cuenta)': 'Subject no longer in the analysis (ignored)',
    'Ninguno. Tocá a alguien en el video para seguirlo desde ese momento, o arrastrá el recuadro.': 'None. Tap someone in the video to follow them from that moment, or drag the crop.',
    'Quitar': 'Remove', 'No hay sujetos reconocidos en esta toma': 'No recognized subjects in this shot', 'Ese sujeto es de otra toma': 'That subject belongs to another shot',
    'Perspectiva del recuadro': 'Crop perspective', 'Que el sujeto no se deforme cuando va por el borde': 'Keep the subject undistorted near the edges',
    'En un gran angular, lo que está cerca del borde sale estirado a lo ancho. Con esto, el recuadro se toma de una versión del cuadro "des-estirada": el sujeto conserva sus proporciones aunque vaya por el borde, sin zoom ni bordes negros. Las verticales y el horizonte siguen rectos.':
      'With a wide-angle lens, whatever is near the edge looks stretched sideways. With this, the crop is taken from an "un-stretched" version of the frame: the subject keeps its proportions even at the edge, with no zoom and no black borders. Verticals and the horizon stay straight.',
    'Intensidad': 'Strength', 'Campo de visión del video': 'Video field of view',
    'Etapas del trabajo': 'Work stages',
    '‹ Anterior': '‹ Back',
    'Siguiente ›': 'Next ›',
    'Elegir o agregar un video': 'Choose or add a video',
    'Lente, giroscopio y relación de aspecto. Después se analiza el video': 'Lens, gyroscope and aspect ratio. Then the video is analyzed',
    'Formato y a quién sigue el recuadro': 'Format and who the frame follows',
    'Gran angular, perspectiva y puntos para deformar la imagen': 'Wide angle, perspective and points to warp the image',
    'Cortes, orden, transiciones y velocidad': 'Cuts, order, transitions and speed',
    'Corrección de color, filtros y LUTs': 'Color correction, filters and LUTs',
    'Calidad y render del video final': 'Quality and render of the final video',
    'Deformación': 'Warp',
    'Corrección': 'Correction',
    'Elegí el formato y a quién sigue el recuadro en cada toma.': 'Choose the format and who the frame follows in each shot.',
    'Gran angular, perspectiva y puntos para acomodar la imagen a mano.': 'Wide angle, perspective and points to adjust the image by hand.',
    'Balance, exposición, filtros y LUTs.': 'Balance, exposure, filters and LUTs.',
    'Calidad, resolución y render del video final.': 'Quality, resolution and render of the final video.',
    'Primero tocá «Analizar video»': 'First tap “Analyze video”',
    'Deformar con puntos': 'Warp with points',
    'Acomodar la imagen a mano': 'Adjust the image by hand',
    'Sobre el resultado aparece una red de puntos: arrastrá uno y la imagen lo sigue. Los del borde se mueven hacia afuera o a lo largo del borde, así nunca queda negro. Doble clic: el punto vuelve a su lugar. Con Mayús se mueve más fino, y con las flechas del teclado de a poquito.': 'A net of points appears over the result: drag one and the image follows it. The ones on the edge move outward or along the edge, so no black areas appear. Double-click: the point goes back to its place. Hold Shift to move more finely, or use the arrow keys for tiny steps.',
    'Puntos': 'Points',
    'Cantidad de puntos': 'Number of points',
    'Cambios amplios y suaves': 'Broad, smooth changes',
    'Más detalle': 'More detail',
    'Máximo detalle': 'Maximum detail',
    'Lo que movés de un lado se repite del otro': 'What you move on one side is mirrored on the other',
    'Mover los dos lados a la vez': 'Move both sides at once',
    'Curvatura': 'Curvature',
    'Cielo y piso': 'Sky and ground',
    'Costados': 'Sides',
    'Verticales': 'Verticals',
    'Izquierda: hunde los lados. Derecha: los infla. Sirve para enderezar líneas curvas': 'Left: pinches the sides. Right: bulges them. Useful to straighten curved lines',
    'Derecha: el cielo y el piso se achican y el centro crece. Izquierda: al revés': 'Right: sky and ground shrink and the center grows. Left: the opposite',
    'Derecha: los costados se achican y el centro crece. Izquierda: al revés': 'Right: the sides shrink and the center grows. Left: the opposite',
    'Para paredes que se cierran: ensancha arriba (izquierda) o abajo (derecha)': 'For converging walls: widens the top (left) or the bottom (right)',
    'Ver sin deformar': 'View without warp',
    'Mantené apretado para ver la imagen sin deformar': 'Hold to see the image without the warp',
    'Puntos para deformar el resultado: arrastralos': 'Points to warp the result: drag them',
    'Gran angular vertical': 'Vertical wide angle', 'Que entre casi todo el ancho del video': 'Fit almost the full width of the video',
    'Para exportar en vertical (por ejemplo 9:16) desde un video horizontal. La escena entera se aleja, como con un lente más abierto, y el centro no se deforma. El cielo y el piso se estiran para llenar el alto y los costados se comprimen un poco. No aparecen bordes negros. Con más cantidad entra más ancho, pero se nota más el estirado de arriba y abajo.':
      'For exporting vertically (for example 9:16) from a horizontal video. The whole scene moves back, as with a wider lens, and the center is not distorted. The sky and the ground stretch to fill the height and the sides are squeezed a little. No black borders appear. A higher amount fits more width, but the stretching at the top and bottom is more noticeable.',
    '0 % = recorte normal · 100 % = todo el ancho de un video 16:9': '0 % = normal crop · 100 % = the full width of a 16:9 video',
    'Ojo de pez vertical': 'Vertical fisheye', 'Meter más ancho del video comprimiendo los costados': 'Fit more of the frame by squeezing the sides',
    'Cantidad': 'Amount', '0 % = recorte normal · 100 % = el doble de ancho': '0 % = normal crop · 100 % = twice as wide',
    'Para exportar en vertical (por ejemplo 9:16) desde un video horizontal. El centro queda igual y los costados se comprimen cada vez más hacia el borde, como en un lente ojo de pez: entra mucho más de la escena (hasta el doble de ancho) a costa de deformar los laterales. Las horizontales se arquean un poco, como en una toma de acción. No aparecen bordes negros. Se puede usar junto con la perspectiva del recuadro.':
      'For vertical exports (for example 9:16) from a horizontal video. The center stays as it is and the sides are squeezed more and more toward the edge, like a fisheye lens: much more of the scene fits (up to twice the width) at the cost of distorting the sides. Horizontal lines bend slightly, like in an action shot. No black borders appear. It can be combined with the crop perspective.',
    'Solo se usa cuando la salida es más angosta que el video (por ejemplo, 9:16 desde 16:9 o 4:3).': 'Only used when the output is narrower than the video (for example, 9:16 from 16:9 or 4:3).',
    'Este video no trae los datos del lente (por ejemplo, porque ya viene estabilizado con Gyroflow). Ajustá el campo de visión hasta que el sujeto se vea natural en el borde: unos 100° para DJI O4 o GoPro ya estabilizados, unos 75° para un celular. Si tenés el video original de la cámara, abrilo a ese: trae el lente y el giroscopio.':
      "This video has no lens data (for example, because it was already stabilized in Gyroflow). Adjust the field of view until the subject looks natural at the edge: about 100° for an already stabilized DJI O4 or GoPro, about 75° for a phone. If you have the camera's original video, open that one instead: it carries the lens and the gyro.",

    // color
    'Balance de blancos automático en este cuadro': 'Automatic white balance on this frame', 'Balance auto': 'Auto balance',
    'Espacio de la cámara (entrada)': 'Camera space (input)', 'LUT de entrada': 'Input LUT', 'Subir LUT .cube': 'Upload .cube LUT',
    'También podés copiarlos en la carpeta': 'You can also copy them into the folder', 'Qué tomas cambia': 'Which shots it changes',
    'Todas las tomas': 'All shots', 'Solo esta toma': 'This shot only', 'LUT creativo': 'Creative LUT', 'Mezcla del LUT': 'LUT mix',
    'Copiar el color de esta toma a todas': "Copy this shot's color to all", 'Ninguno': 'None', 'Cambia todas las tomas.': 'Changes all shots.',
    'Exposición': 'Exposure', 'Temperatura': 'Temperature', 'Tinte (verde ↔ magenta)': 'Tint (green ↔ magenta)', 'Contraste': 'Contrast',
    'Sombras': 'Shadows', 'Luces': 'Highlights', 'Saturación': 'Saturation', 'Lift (sombras)': 'Lift (shadows)', 'Gamma (medios)': 'Gamma (midtones)',
    'Gain (luces)': 'Gain (highlights)', 'Arrastrá para teñir; doble clic = neutro': 'Drag to tint; double-click = neutral',
    'Todas las tomas usan ahora este color': 'All shots now use this color',
    'Natural': 'Natural', 'Vivo': 'Vivid', 'Cálido': 'Warm', 'Frío': 'Cool', 'Cine': 'Cinema', 'Hora dorada': 'Golden hour', 'Película': 'Film',
    'Dramático': 'Dramatic', 'Suave': 'Soft', 'Desaturado': 'Desaturated', 'Blanco y negro': 'Black and white',
    'Rec.709 (normal, sin log)': 'Rec.709 (normal, no log)', 'LUT de entrada (.cube)': 'Input LUT (.cube)',

    // exportar y trabajos
    'Resolución': 'Resolution', 'Upscale a 4K': 'Upscale to 4K', 'IA · Real-ESRGAN (más nítido)': 'AI · Real-ESRGAN (sharper)', 'Rápido · bicúbico': 'Fast · bicubic',
    'Optical flow en cámaras lentas con cuadros repetidos': 'Optical flow on slow motion with repeated frames', '(no se detectaron)': '(none detected)',
    'Cuadros por segundo': 'Frames per second', 'Igual que el original': 'Same as the original', 'Cámara lenta de todo el video': 'Slow motion for the whole video',
    'No (solo la curva de velocidad)': 'No (speed curve only)', 'Encoder': 'Encoder', 'Calidad': 'Quality', 'Máxima': 'Maximum', 'Alta': 'High', 'Liviana': 'Light',
    'Aplicar el color': 'Apply the color', 'Incluir audio original': 'Include original audio',
    'Mide la temperatura de la placa: si se acerca a 80 °C baja el ritmo y, si sigue subiendo, hace una pausa para que se enfríe. Así la notebook no se recalienta ni se apaga.':
      'Watches the GPU temperature: near 80 °C it slows down, and if it keeps rising it pauses to cool off, so the laptop does not overheat and shut down.',
    'Cuidar la temperatura (frena si la GPU se recalienta)': 'Protect temperature (slows down if the GPU overheats)', 'Cuidar la temperatura': 'Protect temperature', 'Renderizar': 'Render',
    'Trabajos': 'Jobs', 'Nada en curso.': 'Nothing running.', 'Videos exportados': 'Exported videos', 'Todavía no exportaste nada.': "You haven't exported anything yet.",
    'Render en cola': 'Render queued', 'Análisis listo': 'Analysis done', 'Análisis': 'Analysis', 'Sincronizar giroscopio': 'Sync gyro',
    'en cola': 'queued', 'corriendo': 'running', 'listo': 'done', 'cancelado': 'cancelled', 'error': 'error', 'en pausa': 'paused',
    'Ver / descargar': 'View / download', 'Mostrar en carpeta': 'Show in folder', '▶ Seguir': '▶ Resume', '⏸ Pausar': '⏸ Pause',
    'Sigue desde donde quedó': 'Continues where it left off',
    'Frena el trabajo para que la PC descanse y se enfríe; no se pierde nada': 'Pauses the job so the computer can rest and cool down; nothing is lost',
    'Retomar': 'Resume', 'Descartar': 'Discard', 'Retomando el render': 'Resuming the render',
    'Cambiaste la edición después: si retomás, empieza de cero con la edición nueva.': 'You changed the edit afterwards: resuming starts over with the new edit.',
    'Se cortó antes de terminar. Retomar sigue desde donde quedó.': 'It stopped before finishing. Resume continues where it left off.',
    '¿Descartar lo que ya estaba renderizado? Se borra y el próximo render empieza de cero.': 'Discard what was already rendered? It is deleted and the next render starts from scratch.',
    'Sin GPU (CPU, lento)': 'No GPU (CPU, slow)',
    'PyTorch quedó instalado sin CUDA. Cerrá la app y corré el instalador nuevo (o «Reparar instalación» del menú Inicio).': 'PyTorch was installed without CUDA. Close the app and run the new installer (or "Repair installation" from the Start menu).',
    'PyTorch quedó instalado sin CUDA. En Pinokio: Reset y después Install.': 'PyTorch was installed without CUDA. In Pinokio: Reset and then Install.',
    'Python quedó instalado en versión Intel (Rosetta) y así no puede usar la GPU del chip Apple. Reinstalá la app.': 'Python was installed as the Intel (Rosetta) version, so it cannot use the Apple chip GPU. Reinstall the app.',
    'PyTorch no puede usar la GPU del chip Apple (Metal). Actualizá macOS y reinstalá la app.': 'PyTorch cannot use the Apple chip GPU (Metal). Update macOS and reinstall the app.',
    'Forzado a procesador (REENCUADRE_GPU=cpu).': 'Forced to CPU (REENCUADRE_GPU=cpu).',
    'No encontré una GPU compatible: todo corre en el procesador.': 'No compatible GPU found: everything runs on the CPU.',
    'La IA (seguimiento, optical flow, 4K) corre en la GPU del chip Apple con Metal; el video se exporta con VideoToolbox.': 'The AI (tracking, optical flow, 4K) runs on the Apple chip GPU with Metal; the video is exported with VideoToolbox.',
    'NVENC H.265 (GPU)': 'NVENC H.265 (GPU)', 'VideoToolbox H.265 (chip de la Mac)': 'VideoToolbox H.265 (Mac chip)', 'VideoToolbox H.264 (chip de la Mac)': 'VideoToolbox H.264 (Mac chip)',
    'x264 (CPU, máxima compatibilidad)': 'x264 (CPU, maximum compatibility)', 'con audio': 'with audio',

    // reversa y cuadro de transiciones
    'Reproducir en reversa (J)': 'Play in reverse (J)', 'Reproducir (espacio o L)': 'Play (space or L)',
    'Dar vuelta: la selección (o todo el clip si no hay nada seleccionado) se reproduce al revés (R)':
      'Reverse: the selection (or the whole clip if nothing is selected) plays backwards (R)',
    '⇄ Reversa': '⇄ Reverse', 'Dar vuelta la selección (R)': 'Reverse the selection (R)',
    'Cuadro de transiciones: elegí la transición general o tocá el rombo de una unión para darle la suya':
      "Transitions panel: pick the general transition, or tap a cut's diamond to give it its own",
    'Seguro: no deja que se recaliente (recomendado)': "Safe: doesn't let it overheat (recommended)",
    'Rápido: solo cerca del límite de la GPU (puede apagar una notebook)': 'Fast: only near the GPU limit (may shut down a laptop)',
    'Apagado': 'Off',
    'Seguro: frena desde unos 80 °C y cuando la placa trabaja cerca de su límite de potencia, para que la notebook no se recaliente ni se apague (más lento). Rápido: frena solo cerca del límite de la GPU, sin mirar la potencia: en una PC de escritorio bien ventilada va bien, en una notebook puede apagarse.':
      'Safe: slows down from about 80 °C and when the card runs near its power limit, so the laptop does not overheat or shut down (slower). Fast: slows down only near the GPU limit, ignoring power: fine on a well-ventilated desktop, may shut down a laptop.',
    // actualizar desde la app
    'Hay una versión nueva de Retimorph': 'A new version of Retimorph is available', '⬆ Actualizar': '⬆ Update',
    'Actualizar Retimorph': 'Update Retimorph', 'Ahora no': 'Not now', 'Página de descargas': 'Downloads page',
    'Actualizar ahora': 'Update now', 'Actualizando Retimorph…': 'Updating Retimorph…',
    'La app se vuelve a abrir sola en un momento. No cierres esta ventana.': "The app reopens by itself in a moment. Don't close this window.",
    'Instalando la versión nueva…': 'Installing the new version…', 'Preparando…': 'Getting ready…',
    'Bajando la versión nueva (git pull)…': 'Downloading the new version (git pull)…', 'Actualizando las dependencias…': 'Updating dependencies…',
    'Instalando…': 'Installing…', 'Tenés la última versión.': 'You have the latest version.',
    'No pude ver si hay versión nueva (¿sin internet?).': "Couldn't check for a new version (no internet?).",
    'No pude ver si hay versión nueva (¿sin internet?)': "Couldn't check for a new version (no internet?)",
    'No pude ver si hay versión nueva': "Couldn't check for a new version",
    'Listo: cerrá y abrí Retimorph desde Pinokio (Stop y Start).': 'Done: close and reopen Retimorph from Pinokio (Stop and Start).',
    'Bajá la versión nueva de la página de descargas.': 'Download the new version from the downloads page.',
    'Hay trabajos en curso: esperá a que terminen (o cancelalos) para actualizar': 'Jobs are running: wait for them to finish (or cancel them) to update',
    'Ya tenés la última versión': 'You already have the latest version', 'No se pudo actualizar': "Couldn't update",
    'Tarda más de lo normal': 'Taking longer than usual',
    'Si la app no se abre sola, abrila de nuevo desde el menú Inicio, el escritorio, Aplicaciones o Pinokio.':
      "If the app doesn't reopen by itself, open it again from the Start menu, the desktop, Applications or Pinokio.",
    'El archivo bajado no coincide con el publicado (huella distinta). Probá de nuevo más tarde.':
      "The downloaded file doesn't match the published one (different checksum). Try again later.",
    // biblioteca: árbol, vistas y menú contextual
    'Biblioteca': 'Library', 'Carpetas': 'Folders', 'Carpeta nueva': 'New folder', 'Secuencia nueva': 'New sequence',
    'Cada carpeta funciona como un proyecto: guarda sus clips y sus secuencias. Arrastrá clips o secuencias encima para moverlos.': 'Each folder works as a project: it keeps its clips and its sequences. Drag clips or sequences onto it to move them.',
    'Secuencias que no están en ninguna carpeta. Las de cada carpeta aparecen debajo de ella.': 'Sequences that are not in any folder. Those of each folder show up under it.',
    'Secuencia nueva (con los clips seleccionados, si hay)': 'New sequence (with the selected clips, if any)', 'Cómo organizar': 'How to organize',
    'Arrastrá clips a una carpeta para moverlos, o a una secuencia para sumarlos al final. Las secuencias también se arrastran a una carpeta. Clic derecho (o': 'Drag clips to a folder to move them, or to a sequence to add them at the end. Sequences can also be dragged to a folder. Right-click (or',
    ') en una carpeta, una secuencia o un clip muestra sus acciones.': ') on a folder, a sequence or a clip shows its actions.',
    'Acciones de esta carpeta': 'Actions for this folder', 'Acciones': 'Actions', 'Acciones de la carpeta': 'Folder actions', 'Acciones de la secuencia': 'Sequence actions',
    'Acciones del clip': 'Clip actions', 'Mostrar u ocultar las secuencias': 'Show or hide the sequences',
    'Todavía no hay carpetas. Con': 'No folders yet. With', 'armás una.': 'you make one.', 'Todas las secuencias están en carpetas.': 'All sequences are in folders.',
    'Más recientes': 'Newest', 'Más antiguos': 'Oldest', 'Nombre': 'Name', 'Duración': 'Duration', 'Orden de los clips': 'Clip order', 'Ordenar': 'Sort',
    'Tamaño de las miniaturas': 'Thumbnail size', 'Compacto: más clips por fila': 'Compact: more clips per row', 'Normal': 'Normal', 'Grande: miniaturas grandes': 'Large: big thumbnails',
    'Vista en grilla': 'Grid view', 'Vista en lista, con todos los datos': 'List view, with all the details', '🎞 Crear secuencia': '🎞 Create sequence',
    'Arma una secuencia nueva con los clips seleccionados, en este orden': 'Builds a new sequence with the selected clips, in this order',
    'Agregar a secuencia': 'Add to sequence', '🎞 Agregar a secuencia…': '🎞 Add to sequence…', 'Video': 'Video', 'Estado': 'Status', 'Agregado': 'Added',
    'Renderizando': 'Rendering', 'En cola para renderizar': 'Queued to render', 'Abrir en el editor': 'Open in the editor', 'Volver a analizar': 'Analyze again',
    'Crear secuencia con este clip': 'Create a sequence with this clip', 'Crear secuencia con estos clips': 'Create a sequence with these clips',
    'Mover a carpeta': 'Move to folder', 'Borrar de la biblioteca': 'Delete from the library', 'Nada para analizar': 'Nothing to analyze',
    'Secuencia con todos sus clips': 'Sequence with all its clips', 'Secuencia vacía en esta carpeta': 'Empty sequence in this folder', 'Renombrar…': 'Rename…',
    'Borrar la carpeta': 'Delete the folder', 'los clips quedan': 'clips stay', 'Ver sus clips en la biblioteca': 'Show its clips in the library',
    'Borrar la secuencia': 'Delete the sequence', 'Carpeta nueva…': 'New folder…', 'Nombre de la secuencia': 'Sequence name', 'Secuencias sueltas': 'Loose sequences',
    // editor: cuatro zonas
    'Resultado': 'Result', 'Formato del video final': 'Format of the final video', 'Volver a ver los dos iguales (Esc)': 'Back to seeing both (Esc)',
    'Ampliar el original (tecla 1). El resultado sigue a la vista, chico y sincronizado. Esc vuelve.': 'Enlarge the original (key 1). The result stays in view, small and in sync. Esc goes back.',
    'Ampliar el resultado (tecla 2). El original sigue a la vista, chico y sincronizado. Esc vuelve.': 'Enlarge the result (key 2). The original stays in view, small and in sync. Esc goes back.',
    'Muestra los recuadros de las personas y vehículos reconocidos sobre el original': 'Shows the boxes of the recognized people and vehicles on the original',
    'Escuchar el audio del clip mientras se reproduce': "Hear the clip's audio while it plays", 'Ver el video sin el color aplicado (para comparar)': 'See the video without the color applied (to compare)',
    'Atajos': 'Shortcuts', 'En el original:': 'On the original:', 'tocá a alguien para seguirlo desde ese momento; arrastrá el recuadro para corregir el encuadre.': 'tap someone to follow them from that moment; drag the box to fix the framing.',
    'Teclado:': 'Keyboard:', 'espacio reproducir · ← → cuadro a cuadro (con Mayús, de a 10) · J / K / L reversa, pausa, adelante · S cortar · R reversa de la selección · Ctrl+Z deshacer · 1 / 2 ampliar original o resultado · C ver sin corregir · Esc volver.': 'space play · ← → frame by frame (with Shift, 10 at a time) · J / K / L reverse, pause, forward · S cut · R reverse the selection · Ctrl+Z undo · 1 / 2 enlarge original or result · C view uncorrected · Esc back.',
    'Mostrar u ocultar las herramientas del montaje': 'Show or hide the edit tools', 'Montaje': 'Edit', '✂ Cortar': '✂ Cut', '+ Del original': '+ From original', 'Cómo se usa': 'How it works',
    'Regla de arriba: mover el cursor. Clic en una toma: seleccionarla. Arrastrar: seleccionar un tramo para borrarlo, duplicarlo, copiarlo o darlo vuelta. Ctrl + rueda: zoom · Rueda: desplazar. El rombo de cada unión elige su transición.': 'Top ruler: move the playhead. Click a shot: select it. Drag: select a stretch to delete, duplicate, copy or reverse it. Ctrl + wheel: zoom · Wheel: scroll. The diamond on each join picks its transition.',
    'Mostrar u ocultar la curva de velocidad': 'Show or hide the speed curve', 'Cómo pasa de una velocidad a otra entre dos puntos': 'How it goes from one speed to another between two points',
    'Borrar todos los puntos: el clip vuelve a velocidad normal': 'Delete all points: the clip goes back to normal speed',
    'Tocá la línea para poner un punto y arrastralo: arriba más rápido, abajo cámara lenta (los cuadros que faltan se inventan con optical flow). Doble clic borra el punto.': 'Tap the line to add a point and drag it: up is faster, down is slow motion (missing frames are made with optical flow). Double-click deletes the point.',
    'Cómo se arma el recuadro en cada toma: seguir a alguien, centrado o fijo': 'How the frame is built in each shot: follow someone, centered or fixed',
    'Corrección de color, LUTs, filtros y medidores': 'Color correction, LUTs, filters and scopes', 'Formato, calidad y render del video final': 'Format, quality and render of the final video',
    'Ocultar el inspector para ver los videos más grandes': 'Hide the inspector to see the videos bigger', 'Ocultar el inspector': 'Hide the inspector', 'Mostrar el inspector': 'Show the inspector',
    'Elige solo a quién seguir en cada momento': 'Picks who to follow at each moment on its own', 'Sigue al sujeto elegido toda la toma': 'Follows the chosen subject the whole shot',
    'Recuadro quieto en el centro': 'Still frame in the center', 'Recuadro quieto donde vos lo pongas': 'Still frame wherever you put it',
    'Vuelve esta toma al encuadre automático': 'Sets this shot back to automatic framing',
    'Cuánto puede acercarse el recuadro para mantener al sujeto grande': 'How much the frame can zoom in to keep the subject big',
    'Qué parte del alto del cuadro ocupa el sujeto': 'How much of the frame height the subject takes',
    'Dónde queda el sujeto de arriba a abajo (más alto = más aire abajo)': 'Where the subject sits from top to bottom (higher = more room below)',
    'Qué tan suave sigue la cámara al sujeto (más = movimientos más lentos y estables)': 'How smoothly the camera follows the subject (more = slower, steadier moves)',
    'Qué hace': 'What it does', 'Cuánta imagen hay en cada nivel de luz, por color': 'How much of the image is at each light level, per color',
    'Luz de cada columna de la imagen, de izquierda a derecha': 'Light of each column of the image, left to right', 'Filtros': 'Filters',
    'Tocá uno para aplicarlo (se ven sobre el espacio de la cámara elegido: D-Log, S-Log…).': 'Tap one to apply it (previewed on the chosen camera space: D-Log, S-Log…).',
    'Vuelve el color a cero': 'Resets the color', 'Cómo grabó la cámara: si es un perfil log (D-Log, S-Log3…) se convierte a color normal': 'How the camera recorded: a log profile (D-Log, S-Log3…) is converted to normal color',
    'También podés copiarlos en la carpeta luts': 'You can also copy them to the luts folder', 'Un look de color encima de la corrección': 'A color look on top of the correction',
    'Donde la cámara repitió cuadros (cámara lenta del celular o del drone), los reemplaza por cuadros nuevos': 'Where the camera repeated frames (phone or drone slow motion), it replaces them with new frames',
    'Opciones avanzadas': 'Advanced options',
    // editor: sin corregir, aire hacia adelante, sugerencias
    'Sin corregir': 'Uncorrected',
    'Ver el cuadro actual tal como salió de la cámara, sin la corrección de lente ni la estabilización (tecla C). Se apaga al reproducir.': 'See the current frame as it came out of the camera, without lens correction or stabilization (key C). It turns off when playing.',
    'La vista previa ya tiene aplicada la corrección (lente, estabilización, estirado). «Sin corregir» muestra el cuadro tal como salió de la cámara.': 'The preview already has the correction applied (lens, stabilization, stretch). «Uncorrected» shows the frame as it came out of the camera.',
    'Cargando el cuadro sin corregir…': 'Loading the uncorrected frame…', 'No se pudo leer el cuadro original': "Couldn't read the original frame", 'Cuadro sin corregir': 'Uncorrected frame',
    'Aire hacia adelante': 'Lead room',
    'Deja espacio delante del sujeto, hacia donde se mueve, como haría un camarógrafo. 0 % = siempre centrado.': 'Leaves space in front of the subject, where it is moving, as a camera operator would. 0 % = always centered.',
    '✨ Sugerir': '✨ Suggest',
    'Busca, con el giroscopio o con el movimiento de la imagen, los momentos de acción (flips, giros, saltos) para ponerles cámara lenta y el tiempo quieto del principio y del final para recortarlo. Antes de aplicar se elige qué usar.': 'Finds, with the gyro or the image motion, the action moments (flips, turns, jumps) to slow them down and the still time at the start and end to trim it. You choose what to use before applying.',
    'Sugerencias': 'Suggestions', 'Sugerencias para el montaje': 'Edit suggestions', 'según el giroscopio': 'from the gyro', 'según el movimiento de la imagen': 'from the image motion',
    'Cerrar (Esc)': 'Close (Esc)', 'Midiendo el movimiento del clip…': "Measuring the clip's motion…",
    'Actividad de la cámara a lo largo del clip: en ámbar los momentos de acción, en gris el tiempo quieto': 'Camera activity along the clip: action moments in amber, still time in gray',
    'Recortar el comienzo quieto': 'Trim the still start', 'Recortar el final quieto': 'Trim the still end', 'Cámara lenta en 1 momento de acción': 'Slow motion at 1 action moment',
    'Ir a ese momento': 'Go to that moment', 'No encontré tiempo quieto al principio o al final ni picos de acción claros en este clip.': "I found no still time at the start or end and no clear action peaks in this clip.",
    'Cámara lenta': 'Slow motion', 'Aplicar': 'Apply',
    'Velocidad en los momentos de acción (los cuadros que faltan se generan con optical flow al renderizar)': 'Speed at the action moments (missing frames are made with optical flow when rendering)',
    'Se puede deshacer con Ctrl+Z. La cámara lenta agrega trabajo de optical flow al render.': 'Undo with Ctrl+Z. Slow motion adds optical flow work to the render.',
    'Ese momento no está en el montaje': "That moment isn't in the edit", 'Listo: recorte aplicado (Ctrl+Z deshace)': 'Done: trim applied (Ctrl+Z undoes)',
    'Primero hay que analizar el clip': 'The clip has to be analyzed first',
    // versión liviana (celular)
    'cámara del iPad o del iPhone': 'iPad or iPhone camera', 'En el iPhone se abre la': 'On the iPhone the', 'versión Light': 'Light version',
    ': subir clips, analizar, elegir el formato, exportar y guardar el video en el teléfono. Para montaje, color y sujetos, tocá «Completa».': ' opens: upload clips, analyze, pick the format, export and save the video to the phone. For montage, color and subjects, tap «Full».',
    'Retimorph Light': 'Retimorph Light', 'Estado de la PC': 'PC status', 'Idioma': 'Language', 'Completa': 'Full',
    'Abrir la versión completa (para pantallas grandes)': 'Open the full version (for big screens)', '＋ Subir videos': '＋ Upload videos',
    'Analizar al subir': 'Analyze on upload', 'Carpetas': 'Folders',
    'Todavía no hay clips. Subí videos desde el iPhone o agregalos en la PC.': 'No clips yet. Upload videos from the iPhone or add them on the PC.',
    'Trabajos': 'Jobs', 'Videos': 'Videos', 'Clips': 'Clips', 'Volver': 'Back', 'Posición': 'Position', 'Archivo': 'File', 'Más opciones': 'More options',
    'Este clip todavía no está analizado: hace falta para encontrar al sujeto y armar el encuadre.': "This clip isn't analyzed yet: it's needed to find the subject and build the framing.",
    'Seguro (recomendado)': 'Safe (recommended)', 'Rápido (puede apagar una notebook)': 'Fast (may shut down a laptop)',
    'Se renderiza en la PC; el video aparece en «Videos» para verlo o guardarlo en el iPhone.': 'It renders on the PC; the video shows up in «Videos» to watch it or save it to the iPhone.',
    'Editar en la versión completa (montaje, color, sujetos…)': 'Edit in the full version (montage, color, subjects…)',
    'Video subido': 'Video uploaded', 'No se pudo cargar la vista previa': "Couldn't load the preview",
    'Exportación en cola: seguila en Trabajos': 'Export queued: follow it in Jobs', 'Renderizando en otra ventana de Retimorph': 'Rendering in another Retimorph window',
    'Análisis': 'Analysis', '▶ Ver el video': '▶ Watch the video', '▶ Ver': '▶ Watch', '⬇ Guardar': '⬇ Save', 'Trabajando': 'Working',
    'Conectado a la PC': 'Connected to the PC', 'Sin conexión con la PC': 'No connection to the PC', 'Versión liviana para el celular': 'Light version for phones',
    // cerrar Retimorph y renders reales
    'Cerrar Retimorph: apaga todo (también las copias que hayan quedado abiertas). Un render en curso se corta y después se puede retomar.':
      'Close Retimorph: shuts everything down (including copies left open). A running render stops and can be resumed later.',
    'Retimorph se cerró': 'Retimorph is closed', 'Se apagaron todos sus procesos. Ya podés cerrar esta ventana.': 'All its processes were shut down. You can close this window now.',
    'Si hacen el mismo render a la vez la placa trabaja el doble y el video sale roto.': 'If they do the same render at once the card works twice as hard and the video comes out broken.',
    'Cerrar las otras copias': 'Close the other copies', 'en otra ventana de Retimorph': 'in another Retimorph window', 'Detener': 'Stop',
    'Render a medias': 'Half-done render', 'Pedido de detener enviado': 'Stop request sent', 'Se cerró 1 copia': '1 copy closed',
    '¿Detener ese render? Lo ya hecho queda guardado y después podés retomarlo.': 'Stop that render? What is done stays saved and you can resume it later.',
    'Hay un trabajo en curso: si cerrás se corta (lo ya renderizado queda y después podés retomarlo). ¿Cerrar Retimorph?':
      'A job is running: closing stops it (what is rendered stays and you can resume later). Close Retimorph?',
    '¿Cerrar Retimorph? Se apagan todos sus procesos.': 'Close Retimorph? All its processes will shut down.',
    'Ese render ya no está corriendo': "That render isn't running anymore",
    'Ese render se está haciendo en otra ventana de Retimorph: detenelo primero': 'That render is running in another Retimorph window: stop it first',
    'Este render ya se está haciendo en otra ventana de Retimorph. Cerrá las copias de más (o reiniciá la PC), abrí Retimorph una sola vez y tocá Retomar.':
      'This render is already running in another Retimorph window. Close the extra copies (or restart the PC), open Retimorph once and tap Resume.',
    // biblioteca de clips
    'Biblioteca de clips: agregar, analizar y ordenar en carpetas': 'Clip library: add, analyze and sort into folders',
    '📁 Clips': '📁 Clips', '+ Carpeta': '+ Folder', '🎞 Secuencias': '🎞 Sequences', 'Todos los clips': 'All clips',
    '📚 Todos los clips': '📚 All clips', '📄 Sin carpeta': '📄 No folder', 'Sin carpeta': 'No folder',
    'Renombrar o borrar esta carpeta': 'Rename or delete this folder',
    'Cada video que agregues se analiza solo (con la corrección automática); los análisis van uno detrás de otro':
      'Every video you add is analyzed automatically (with the automatic correction); analyses run one after another',
    'Analizar al agregar': 'Analyze on add', '+ Agregar videos': '+ Add videos',
    'Soltá uno o varios videos acá': 'Drop one or more videos here', 'o tocá para elegirlos': 'or tap to choose them',
    'Carpeta': 'Folder', 'Agregar todos los nuevos': 'Add all new ones', 'Ruta de un video o de una carpeta': 'Path of a video or a folder',
    'Con una carpeta se agregan todos sus videos (sin copiarlos) en una carpeta con ese nombre.':
      'With a folder, all its videos are added (without copying them) into a folder with that name.',
    'Ruta del video o de la carpeta': 'Path of the video or folder', 'Agregar': 'Add', 'Mostrar': 'Show', 'Todos': 'All',
    'Analizados': 'Analyzed', 'Buscar…': 'Search…', 'Buscar clips': 'Search clips', 'Seleccionar todo': 'Select all',
    '⚙ Analizar': '⚙ Analyze', 'Mover a': 'Move to', 'Agregar a secuencia': 'Add to sequence', '🗑 Borrar': '🗑 Delete',
    '📁 Mover a…': '📁 Move to…', '+ Carpeta nueva…': '+ New folder…', '🎞 A secuencia…': '🎞 To sequence…',
    '+ Secuencia nueva': '+ New sequence', 'Seleccionar': 'Select', 'Falta el video': 'Video missing', 'En cola': 'Queued',
    '✓ Analizado': '✓ Analyzed', 'Error': 'Error', '✓ agregado': '✓ added', 'No hay clips con ese filtro.': 'No clips match that filter.',
    'Esos videos ya estaban en la biblioteca': 'Those videos were already in the library', 'Eso no parece un video': "That doesn't look like a video",
    'No encuentro el video original de este clip (¿se movió o se borró?)': "I can't find this clip's original video (was it moved or deleted?)",
    'Nombre de la carpeta nueva': 'Name of the new folder', 'Nombre de la carpeta': 'Folder name',
    'Esos clips ya están analizados. ¿Volver a analizarlos? (se mantiene la edición)': 'Those clips are already analyzed. Analyze them again? (the edit is kept)',
    'Poné un nombre para la carpeta': 'Give the folder a name', 'Falta el nombre': 'The name is missing',
    // secuencia: varios clips en un video final
    'Unir varios clips en un solo video final, con transiciones': 'Join several clips into one final video, with transitions',
    '🎞 Secuencia': '🎞 Sequence', 'Secuencia': 'Sequence', 'Secuencias': 'Sequences',
    '🎞 Secuencias: varios clips en un solo video': '🎞 Sequences: several clips in one video',
    'Juntá proyectos ya editados uno detrás de otro, con cortes o transiciones, y exportalos como un único video.':
      'Line up edited projects one after another, with cuts or transitions, and export them as a single video.',
    '+ Nueva secuencia': '+ New sequence', '+ Nueva': '+ New', 'Todavía no armaste ninguna secuencia.': "You haven't made a sequence yet.",
    'Nombre de la secuencia': 'Sequence name',
    'Borrar esta secuencia (no borra los proyectos ni los videos)': 'Delete this sequence (projects and videos are kept)',
    'Cada clip sale con su propia edición (encuadre, montaje, color, velocidad). Arrastrá las tarjetas para cambiar el orden y tocá el botón entre dos clips para elegir la transición.':
      'Each clip keeps its own edit (framing, montage, color, speed). Drag the cards to reorder them and tap the button between two clips to choose the transition.',
    'Línea de tiempo': 'Timeline',
    'Las transiciones solapan los clips: el final de uno se mezcla con el comienzo del siguiente.':
      'Transitions overlap the clips: the end of one blends into the start of the next.',
    'Último render': 'Last render', 'Transición general': 'Default transition',
    'Vale para todas las uniones que no tengan una propia.': 'Applies to every junction that has none of its own.',
    'Duración de la transición general': 'Length of the default transition', 'Duración de la transición': 'Transition length',
    'Fundido': 'Dissolve', 'Negro': 'Black', 'Blanco': 'White',
    'Exportar secuencia': 'Export sequence', 'Formato de la secuencia': 'Sequence format',
    'Mide la temperatura de la placa: si se acerca a 80 °C baja el ritmo y, si sigue subiendo, hace una pausa para que se enfríe.':
      'Watches the graphics card temperature: near 80 °C it slows down and, if it keeps rising, pauses to cool off.',
    'Renderizar secuencia': 'Render sequence',
    'Los clips que no cambiaron desde el último render de la secuencia no se vuelven a renderizar.':
      'Clips that did not change since the last sequence render are not rendered again.',
    'Agregar clips a la secuencia': 'Add clips to the sequence', 'Agregar clips': 'Add clips',
    'Tocá un proyecto para sumarlo al final. Podés sumar el mismo más de una vez.': 'Tap a project to add it at the end. You can add the same one more than once.',
    'No hay proyectos: abrí un video primero.': 'No projects: open a video first.',
    'Se borró el proyecto': 'The project was deleted', '(proyecto borrado)': '(deleted project)', 'Sin analizar': 'Not analyzed',
    'Mover a la izquierda': 'Move left', 'Mover a la derecha': 'Move right', 'Analizar': 'Analyze', '✎ Editar': '✎ Edit',
    'Abrir este clip en el editor': 'Open this clip in the editor',
    'Sacar de la secuencia (no borra el proyecto)': 'Remove from the sequence (the project is kept)',
    'Agregá clips para armar la secuencia.': 'Add clips to build the sequence.', 'Agregá clips a la secuencia': 'Add clips to the sequence',
    'Misma transición en todas las uniones': 'Same transition on every junction', 'Secuencia en cola': 'Sequence queued',
    'Análisis en cola': 'Analysis queued',
    '¿Borrar esta secuencia? Los proyectos y los videos ya exportados no se borran.': 'Delete this sequence? Projects and exported videos are kept.',
    'La secuencia no tiene clips': 'The sequence has no clips',
    'Hay clips de proyectos que se borraron: sacalos de la secuencia': 'Some clips come from deleted projects: remove them from the sequence',
    'La secuencia se está renderizando: cancelá el trabajo primero': 'The sequence is rendering: cancel the job first',
    'Falta un clip: se borró su proyecto': 'A clip is missing: its project was deleted',
    'No existe la secuencia': "The sequence doesn't exist", 'Secuencia inválida': 'Invalid sequence',
    '▦ Transiciones': '▦ Transitions', 'Duración': 'Length', 'Aplicar a todas las uniones': 'Apply to all cuts',
    'Usar la general': 'Use the general one', 'general (todas las uniones)': 'general (all cuts)',
    'Propia de esta unión': 'Specific to this cut', 'Usa la general': 'Uses the general one',
    'Transición de esta unión: tocá para elegirla': 'Transition at this cut: tap to choose it',
    'Transición aplicada a todas las uniones': 'Transition applied to all cuts',
    'Todo el clip va al revés (tocá de nuevo para volver)': 'The whole clip plays backwards (tap again to undo)',
    'La selección va al revés': 'The selection plays backwards',

    // avisos del montaje
    'No se puede borrar todo el video': "You can't delete the whole video", 'El cursor ya está en un corte': 'The playhead is already on a cut',
    'Primero seleccioná un tramo arrastrando sobre la línea de tiempo': 'First select a range by dragging on the timeline', 'No hay nada copiado': 'Nothing copied',
    'Seleccioná el tramo a duplicar': 'Select the range to duplicate', 'Duplicado: la copia quedó seleccionada': 'Duplicated: the copy is selected',
    'Seleccioná un tramo arrastrando sobre la línea de tiempo': 'Select a range by dragging on the timeline', 'Deshecho': 'Undone', 'Rehecho': 'Redone',
    'Tramo del original agregado en el cursor (queda seleccionado)': 'Range from the original added at the playhead (it stays selected)',
    'Montaje restaurado al video original completo (Ctrl+Z para volver)': 'Edit restored to the full original video (Ctrl+Z to go back)',
    'Regla de arriba: mover el cursor': 'Top ruler: move the playhead', 'Clic en el video: seleccionar la toma': 'Click on the video: select the shot',
    'Arrastrar: seleccionar un tramo': 'Drag: select a range', 'Ctrl + rueda: zoom': 'Ctrl + wheel: zoom', 'Rueda: desplazar': 'Wheel: scroll',

    // servidor: progreso y errores
    'Esperando turno…': 'Waiting in queue…', 'Preparando la corrección…': 'Preparing the correction…', 'Preparando modelos y corrección…': 'Preparing models and correction…',
    'Listo': 'Done', 'Cancelado': 'Cancelled', 'En pausa: tocá Seguir para continuar': 'Paused: tap Resume to continue',
    'Creando vista previa liviana…': 'Creating a light preview…', 'Terminando la vista previa…': 'Finishing the preview…',
    'Calculando el zoom para que no se vean bordes…': 'Calculating the zoom to hide the borders…',
    'Buscando el desfase entre el giroscopio y el video…': 'Finding the offset between the gyro and the video…', 'Ajustando la sincronización…': 'Refining the sync…',
    'Uniendo las partes y el audio…': 'Joining the parts and the audio…', '⚠ a batería: enchufala para que vaya rápido': '⚠ on battery: plug it in to go fast',
    'Proyecto inválido': 'Invalid project', 'No existe el proyecto': 'The project does not exist', 'El video todavía no está analizado': 'The video is not analyzed yet',
    'Hay un render de este proyecto en curso': 'A render of this project is running', 'Todavía no hay vista previa': 'There is no preview yet',
    'Este video no tiene giroscopio: subí el archivo primero': 'This video has no gyro data: upload the file first', 'No hay cuadro en ese tiempo': 'No frame at that time',
    'Solo LUTs .cube': '.cube LUTs only', 'Primero analizá el video': 'Analyze the video first',
    'El acceso desde la red se activa o se apaga solo desde la PC': 'Network access can only be turned on or off from the computer',
    'Solo desde la PC': 'Only from the computer', 'El acceso desde la red está apagado': 'Network access is off',
    'La carpeta se abre en la PC: usá «Ver / descargar» desde este dispositivo': 'The folder opens on the computer: use "View / download" from this device',
    'Solo se aceptan LUTs 3D (.cube con LUT_3D_SIZE)': 'Only 3D LUTs are accepted (.cube with LUT_3D_SIZE)', 'No se pudo decodificar el video': "The video couldn't be decoded",
    'Este proyecto no tiene datos de giroscopio': 'This project has no gyro data', 'El archivo no tiene video': 'The file has no video',
    'No pude leer el tamaño del video': "Couldn't read the video size", 'Muy pocos datos de orientación': 'Too little orientation data',
    'No encontré datos de giroscopio en el archivo': 'No gyro data found in the file',
    'No pude medir el movimiento en el video (muy pocos detalles para seguir)': "Couldn't measure the motion in the video (too little detail to track)",
    'El archivo de giroscopio no se superpone con el video': "The gyro file doesn't overlap the video", 'No pude sincronizar el giroscopio con el video': "Couldn't sync the gyro with the video",
    'Este FFmpeg no tiene ProRes': 'This FFmpeg has no ProRes',
    'No hay encoder H.265 de 10 bits disponible (ni NVENC, ni VideoToolbox, ni x265)': 'No 10-bit H.265 encoder available (no NVENC, VideoToolbox or x265)',
    'No queda nada para renderizar (¿recortaste todo?)': 'Nothing left to render (did you cut everything?)',
    'No encontré FFmpeg. Reinstalá la app (requirements incluye imageio-ffmpeg).': "FFmpeg not found. Reinstall the app (requirements include imageio-ffmpeg).",
    'No encontré una red local: conectá la PC al WiFi o por cable.': 'No local network found: connect the computer to WiFi or a cable.',
    'buena': 'good', 'regular': 'fair', 'mala': 'poor', 'normal': 'normal', 'elevada': 'raised', 'alta': 'high', 'crítica': 'critical',
  };

  // clases de sujetos (YOLO) que muestra el editor
  const CLASES = { persona: 'person', bici: 'bike', auto: 'car', moto: 'motorbike', colectivo: 'bus', 'camión': 'truck', bote: 'boat',
    perro: 'dog', caballo: 'horse', 'esquís': 'skis', snowboard: 'snowboard', pelota: 'ball', skate: 'skateboard', surf: 'surfboard',
    objeto: 'object', sujeto: 'subject', tabla: 'board' };
  Object.assign(D, CLASES);

  // ---------------------------------------------------------------- textos con partes variables
  const x = (s) => tr1(s);  // traduce un pedazo (o lo deja igual)
  const P = [
    [/^Cámara lenta en (\d+) momentos de acción$/, (m, n) => `Slow motion at ${n} action moments`],
    [/^Listo: recorte y (\d+) cámaras? lentas? \(Ctrl\+Z deshace\)$/, (m, n) => `Done: trim and ${n} slow motion${n === '1' ? '' : 's'} (Ctrl+Z undoes)`],
    [/^Listo: (\d+) cámaras? lentas? \(Ctrl\+Z deshace\)$/, (m, n) => `Done: ${n} slow motion${n === '1' ? '' : 's'} (Ctrl+Z undoes)`],
    [/^No pude medir el movimiento del clip: (.+)$/, (m, e) => `Couldn't measure the clip's motion: ${e}`],
    [/^(\d+) pendientes? de análisis$/, (m, n) => `${n} waiting for analysis`],
    [/^(\d+) sin analizar$/, (m, n) => `${n} not analyzed`],
    [/^(.+): (\d+) clips?(, (\d+) secuencias)?$/, (m, c, n, x, k) => `${c}: ${n} clips${k ? ', ' + k + ' sequences' : ''}`],
    [/^(.+) · (\d+) clips?( · última abierta)?$/, (m, c, n, u) => `${c} · ${n} clip${n === '1' ? '' : 's'}${u ? ' · last opened' : ''}`],
    [/^Borrar (\d+) clips$/, (m, n) => `Delete ${n} clips`],
    [/^(\d+) clips seleccionados$/, (m, n) => `${n} clips selected`],
    [/^Analizar los (\d+) pendientes$/, (m, n) => `Analyze the ${n} pending`],
    [/^Secuencia movida a (.+)$/, (m, c) => `Sequence moved to ${c === 'Secuencias sueltas' ? 'Loose sequences' : c}`],
    [/^Duplicada: (.+)$/, (m, c) => `Duplicated: ${c}`],
    [/^Nuevo nombre para «(.+)»$/, (m, c) => `New name for «${c}»`],
    [/^(\d+) clips$/, (m, n) => `${n} clips`],
    [/^(\d+) videos subidos$/, (m, n) => `${n} videos uploaded`],
    [/^Video listo: (.+)$/, (m, v) => `Video ready: ${v}`],
    [/^No hay conexión con la PC: (.+)$/, (m, v) => `No connection to the PC: ${v}`],
    [/^Hay (\d+) copias de Retimorph abiertas$/, (m, n) => `${n} copies of Retimorph are open`],
    [/^Se cerraron (\d+) copias$/, (m, n) => `${n} copies closed`],
    [/^(\d+) clips?$/, (m, n) => m],
    [/^(\d+) seleccionados?$/, (m, n) => `${n} selected`],
    [/^⚙ Analizar los (\d+) sin analizar$/, (m, n) => `⚙ Analyze the ${n} not analyzed`],
    [/^(\d+) análisis en cola \(van uno detrás de otro\)$/, (m, n) => `${n} analyses queued (they run one after another)`],
    [/^Agregado: (.+)$/, (m, v) => `Added: ${v}`],
    [/^(\d+) videos agregados$/, (m, n) => `${n} videos added`],
    [/^No pude leer: (.+)$/, (m, v) => `Couldn't read: ${v}`],
    [/^(\d+) clips? movidos? a (.+)$/, (m, n, c) => `${n} clip${n === '1' ? '' : 's'} moved to ${c === 'Sin carpeta' ? 'No folder' : c}`],
    [/^Sumados (\d+) clips? a (.+)$/, (m, n, c) => `Added ${n} clip${n === '1' ? '' : 's'} to ${c}`],
    [/^No hay videos en esa carpeta: (.+)$/, (m, v) => `No videos in that folder: ${v}`],
    [/^¿Borrar (\d+) clips? de la biblioteca\? [\s\S]*$/, (m, n) => `Delete ${n} clip${n === '1' ? '' : 's'} from the library? Their analysis and edit are deleted. The original videos stay, except those you uploaded from the browser (they are in the entrada folder).`],
    [/^¿Borrar la carpeta «(.+)»\? [\s\S]*$/, (m, c) => `Delete the folder «${c}»? The clips are not deleted: they move to No folder.`],
    [/^Nuevo nombre para «(.+)» [\s\S]*$/, (m, c) => `New name for «${c}» (leave it empty and accept to delete the folder; the clips move to No folder)`],
    [/^⬆ Actualizar a (\S+)$/, (m, v) => `⬆ Update to ${v}`],
    [/^Retimorph (\S+) está disponible$/, (m, v) => `Retimorph ${v} is available`],
    [/^Tenés la (\S+)\. Novedades:$/, (m, v) => `You have ${v}. What's new:`],
    [/^Tenés la última versión \((\S+)\)$/, (m, v) => `You have the latest version (${v})`],
    [/^Instalando la versión (\S+)…$/, (m, v) => `Installing version ${v}…`],
    [/^Bajando el instalador de la versión (\S+)…$/, (m, v) => `Downloading the installer for version ${v}…`],
    [/^Bajando la versión (\S+)…$/, (m, v) => `Downloading version ${v}…`],
    [/^Instalando la versión (\S+): la app se vuelve a abrir sola\.( No cierres esta ventana\.)?$/, (m, v, x) => `Installing version ${v}: the app reopens by itself.` + (x ? " Don't close this window." : '')],
    [/^Abriendo la versión (\S+)…( No cierres esta ventana\.)?$/, (m, v, x) => `Opening version ${v}…` + (x ? " Don't close this window." : '')],
    [/^Reiniciando…( No cierres esta ventana\.)?$/, (m, x) => 'Restarting…' + (x ? " Don't close this window." : '')],
    [/^La app volvió a abrir con la versión (\S+)\. Probá de nuevo o bajala de la página de descargas\.$/, (m, v) => `The app reopened with version ${v}. Try again or download it from the downloads page.`],
    [/^Frenó por temperatura el (\d+) % del tiempo(?: \(máximo (\d+) °C\))?$/, (m, a, b) => `Slowed for temperature ${a} % of the time` + (b ? ` (max ${b} °C)` : '')],
    // secuencia
    [/^Secuencia (\S+) (\S+)$/, (m, a, r) => `Sequence ${a} ${r}`],
    [/^Clip (\d+) de (\d+) \((.+)\)$/, (m, a, b, n) => `Clip ${a} of ${b} (${n})`],
    [/^Clip (\d+) de (\d+) listo$/, (m, a, b) => `Clip ${a} of ${b} done`],
    [/^Uniendo los clips: (\d+) de (\d+) s$/, (m, a, b) => `Joining the clips: ${a} of ${b} s`],
    [/^Primero analizá: (.+)$/, (m, v) => `Analyze first: ${v}`],
    [/^FFmpeg no pudo unir la secuencia: ([\s\S]+)$/, (m, v) => `FFmpeg couldn't join the sequence: ${v}`],
    [/^Sumado: (.+)$/, (m, v) => `Added: ${v}`],
    [/^Editando (.+): volvé con 🎞 Secuencia$/, (m, v) => `Editing ${v}: go back with 🎞 Sequence`],
    [/^(\S+) en el editor$/, (m, v) => `${v} in the editor`],
    [/^(\S+ s) \(de (\S+ s) a (\S+ s)\)$/, (m, d, a, b) => `${d} (from ${a} to ${b})`],
    [/^(\S+ s) \(entra (\S+ s): el clip es corto\)$/, (m, d, e) => `${d} (fits ${e}: the clip is short)`],
    [/^Transición entre (\d+) y (\d+): (.+) \((propia|general)\)$/, (m, a, b, t, p) => `Transition between ${a} and ${b}: ${tr1(t)} (${p === 'propia' ? 'own' : 'default'})`],
    [/^unión (\d+)$/, (m, v) => `junction ${v}`],
    [/^Toma (\d+) de (\d+)$/, (m, a, b) => `Shot ${a} of ${b}`],
    [/^Toma (\d+) en automático$/, (m, a) => `Shot ${a} on automatic`],
    [/^(\S+) (\d+)$/, (m, c, n) => (Object.prototype.hasOwnProperty.call(CLASES, c) ? CLASES[c] + ' ' + n : m)],
    [/^Seguir a (.+) toda la toma$/, (m, s) => `Follow ${x(s)} for the whole shot`],
    [/^Seguir a (.+)$/, (m, s) => `Follow ${x(s)}`],
    [/^Siguiendo a (.+) desde (\S+)$/, (m, s, t) => `Following ${x(s)} from ${t}`],
    [/^Recuadro corregido en (\S+)$/, (m, t) => `Crop corrected at ${t}`],
    [/^Giroscopio sincronizado \((\S+)\)$/, (m, q) => `Gyro synced (${x(q)})`],
    [/^Render listo: (.+)$/, (m, n) => `Render done: ${n}`],
    [/^Render a medias (.*)$/, (m, r) => `Half-finished render ${r}`],
    [/^(\d+) % hecho$/, (m, p) => `${p} % done`],
    [/^(\d+) cuadros con optical flow$/, (m, n) => `${n} optical-flow frames`],
    [/^\((\d+) cuadros repetidos\)$/, (m, n) => `(${n} repeated frames)`],
    [/^(.+) \(sin analizar\)$/, (m, n) => `${n} (not analyzed)`],
    [/^(.+) \(\.mp4, el más compatible\)$/, (m, n) => `${x(n)} (.mp4, most compatible)`],
    [/^(.+) \(\.mov, para editar\)$/, (m, n) => `${x(n)} (.mov, for editing)`],
    [/^(.+) \(\.mp4\)$/, (m, n) => `${x(n)} (.mp4)`],
    [/^(H\.26[45]) (\d+) bits$/, (m, c, b) => `${c} ${b}-bit`],
    [/^(\d+) bits$/, (m, b) => `${b}-bit`],
    [/^Sin GPU: (.+) sin usar$/, (m, g) => `No GPU: ${g} not in use`],
    [/^(.+?) no se está usando\. (.+)$/, (m, g, r) => `${g} is not being used. ${x(r)}`],
    [/^(.+?) \[torch ([^\]]*)\]$/, (m, a, t) => `${x(a)} [torch ${t}]`],
    [/^PyTorch tiene CUDA pero no ve la placa: actualizá el driver de NVIDIA \(hoy (.+)\) y reiniciá la PC\.$/,
      (m, d) => `PyTorch has CUDA but cannot see the GPU: update the NVIDIA driver (currently ${d}) and restart the computer.`],
    [/^No se pudo guardar: (.+)$/, (m, e) => `Couldn't save: ${x(e)}`],
    [/^No hay conexión con el servidor: (.+)$/, (m, e) => `No connection to the server: ${e}`],
    [/^No pude abrir el acceso desde la red: (.+)$/, (m, e) => `Couldn't open network access: ${x(e)}`],
    [/^Error: (.+)$/, (m, e) => `Error: ${x(e)}`],
    [/^Color: (.+)$/, (m, e) => `Color: ${x(e)}`],
    // corrección
    [/^\(archivo (.+)\)$/, (m, f) => `(file ${f})`],
    [/^La cámara ya estabilizó este video \((.+)\)\.$/, (m, s) => `The camera already stabilized this video (${s === 'estabilización de la cámara' ? 'camera stabilization' : s}).`],
    [/^Sincronizado: desfase (.+)$/, (m, v) => `Synced: offset ${v}`],
    [/^deriva (.+)$/, (m, v) => `drift ${v}`],
    [/^calidad (\S+)$/, (m, q) => `quality ${x(q)}`],
    [/^del perfil: (.+)$/, (m, v) => `from profile: ${v}`],
    [/^(.+) \(oficial\)$/, (m, n) => `${x(n)} (official)`],
    [/^campo de visión (.+)$/, (m, v) => `field of view ${v}`],
    [/^lectura (.+)$/, (m, v) => `readout ${v}`],
    [/^Genérico (ojo de pez|rectilíneo) (.+)$/, (m, t, v) => `Generic ${t === 'ojo de pez' ? 'fisheye' : 'rectilinear'} ${v}`],
    [/^El video es (\S+) \((\S+)\)\. Estirado queda en 16:9; con 100 % el centro conserva las proporciones y se estiran los bordes\.$/,
      (m, r, a) => `The video is ${r} (${a}). Stretched it becomes 16:9; at 100 % the center keeps its proportions and the edges are stretched.`],
    [/^zoom hasta (.+)$/, (m, v) => `zoom up to ${v}`],
    [/^Leyendo (.+)…$/, (m, f) => `Reading ${f}…`],
    [/^Aberración: rojo (.+) %, azul (.+) %$/, (m, r, b) => `Aberration: red ${r} %, blue ${b} %`],
    // color
    [/^La toma (\d+) tiene su propio color\.$/, (m, n) => `Shot ${n} has its own color.`],
    [/^La toma (\d+) usa el color de todas; al cambiar algo pasa a tener el suyo\.$/, (m, n) => `Shot ${n} uses the shared color; changing anything gives it its own.`],
    [/^(\d+) toma\(s\) tienen su propio color \(marcadas en violeta en la línea de tiempo\)\.$/, (m, n) => `${n} shot(s) have their own color (marked in purple on the timeline).`],
    [/^Balance: temperatura (\S+), tinte (\S+)$/, (m, t, c) => `Balance: temperature ${t}, tint ${c}`],
    [/^LUT agregado: (.+)$/, (m, n) => `LUT added: ${n}`],
    [/^Filtro: (.+?)( \(solo esta toma\))?$/, (m, f, s) => `Filter: ${x(f)}${s ? ' (this shot only)' : ''}`],
    [/^(.+) general$/, (m, n) => `${x(n)} master`],
    [/^negros (.+)$/, (m, v) => `blacks ${v}`],
    [/^blancos (.+)$/, (m, v) => `whites ${v}`],
    // montaje y velocidad
    [/^desde (\S+)$/, (m, t) => `from ${t}`],
    [/^Montaje (\S+)$/, (m, t) => `Edit ${t}`],
    [/^(\d+) tramos$/, (m, n) => `${n} clips`],
    [/^selección (\S+) → (\S+)$/, (m, a, b) => `selection ${a} → ${b}`],
    [/^copiado (\S+) s \(Pegar lo pone en el cursor\)$/, (m, v) => `copied ${v} s (Paste puts it at the playhead)`],
    [/^Cortado en (\S+)$/, (m, t) => `Split at ${t}`],
    [/^unión (\d+) · (\S+)$/, (m, j, t) => `cut ${j} · ${t}`],
    [/^Copiado: (.+)$/, (m, v) => `Copied: ${v}`],
    [/^Pegado en (\S+)$/, (m, t) => `Pasted at ${t}`],
    [/^Borrado (.+)$/, (m, v) => `Deleted ${v}`],
    [/^Duración final (\S+) \(original (\S+)\)$/, (m, a, b) => `Final length ${a} (original ${b})`],
    [/^(\d+)% en (\S+)$/, (m, v, t) => `${v}% at ${t}`],
    // servidor: progreso
    [/^Buscando cortes y cuadros repetidos… (.+)$/, (m, v) => `Finding cuts and repeated frames… ${v}`],
    [/^Reconociendo sujetos… (\S+) \((.+) cuadros\/s\)$/, (m, v, r) => `Recognizing subjects… ${v} (${r} frames/s)`],
    [/^Midiendo el movimiento del video… (.+)$/, (m, v) => `Measuring the motion in the video… ${v}`],
    [/^Cuadro (\S+)$/, (m, v) => `Frame ${v}`],
    [/^(\S+) cuadros\/s$/, (m, v) => `${v} frames/s`],
    [/^faltan ~(\d+) min$/, (m, v) => `~${v} min left`],
    [/^retomado desde el (\d+) %$/, (m, v) => `resumed from ${v} %`],
    [/^regulando al (\d+) %$/, (m, v) => `throttled to ${v} %`],
    [/^(\d+) pausas? para enfriar$/, (m, v) => `${v} cooling pause${v === '1' ? '' : 's'}`],
    [/^temperatura de la Mac (\S+)$/, (m, v) => `Mac temperature ${x(v)}`],
    [/^Pausa para enfriar la (GPU|Mac): Mac (\S+)$/, (m, g, v) => `Cooling pause for the ${g}: Mac ${x(v)}`],
    [/^Pausa para enfriar la (GPU|Mac): (.+)$/, (m, g, v) => `Cooling pause for the ${g}: ${v}`],
    [/^En pausa: tocá Seguir para continuar$/, () => 'Paused: tap Resume to continue'],
    // servidor: errores con detalle
    [/^No encuentro ese archivo: (.+)$/, (m, v) => `Can't find that file: ${v}`],
    [/^No pude leer el video: (.+)$/, (m, v) => `Couldn't read the video: ${v}`],
    [/^No pude leer el giroscopio de ese archivo: (.+)$/, (m, v) => `Couldn't read the gyro from that file: ${x(v)}`],
    [/^No pude armar la corrección: (.+)$/, (m, v) => `Couldn't build the correction: ${v}`],
    [/^No pude medir la aberración: (.+)$/, (m, v) => `Couldn't measure the aberration: ${v}`],
    [/^No encuentro el LUT (.+)$/, (m, v) => `Can't find the LUT ${v}`],
    [/^No pude leer el cuadro (\d+) de la fuente$/, (m, v) => `Couldn't read frame ${v} of the source`],
    [/^Faltan (\S+) GB libres en el disco para armar el video final\. Liberá espacio y tocá Retomar: lo ya renderizado no se vuelve a hacer\.$/,
      (m, v) => `${v} GB more free disk space is needed to build the final video. Free some space and tap Resume: what is already rendered is not redone.`],
    [/^No pude unir las partes: ([\s\S]+)$/, (m, v) => `Couldn't join the parts: ${v}`],
    [/^El encoder falló: ([\s\S]+)$/, (m, v) => `The encoder failed: ${v}`],
    [/^Pesos de RIFE incompletos: (.+)$/, (m, v) => `Incomplete RIFE weights: ${v}`],
  ];

  const LETRAS = /[A-Za-zÁÉÍÓÚáéíóúÑñ]{2}/;
  const norm = (s) => s.replace(/\s+/g, ' ').trim();

  function tr1(k) {
    if (Object.prototype.hasOwnProperty.call(D, k)) return D[k];
    for (const [re, f] of P) {
      const m = k.match(re);
      if (m) {
        const r = f(...m);
        if (r !== k) return r;
      }
    }
    return k;
  }
  // texto completo: tal cual, con partes variables, o por pedazos separados por " · " o " — "
  function tr(s) {
    if (typeof s !== 'string') return s;
    if (/^\s*\d+,\d+ s\s*$/.test(s)) return s.replace(',', '.');  // 0,5 s -> 0.5 s
    if (!LETRAS.test(s)) return s;
    const k = norm(s);
    let r = tr1(k);
    if (r === k && /( · | — | ·$)/.test(k)) {
      const partes = k.split(/( · | — | ·$)/);
      const tp = partes.map((p, i) => (i % 2 || !p ? p : tr1(p)));
      if (tp.some((p, i) => p !== partes[i])) r = tp.join('');
    }
    if (r === k) return s;
    const ini = s.match(/^\s*/)[0], fin = s.match(/\s*$/)[0];
    return (ini ? ' ' : '') + r + (fin ? ' ' : '');
  }

  // ---------------------------------------------------------------- aplicar al DOM
  const ATRS = ['title', 'placeholder', 'aria-label', 'alt'];
  const NO = new Set(['SCRIPT', 'STYLE', 'CODE', 'TEXTAREA']);
  const orig = new WeakMap();  // nodo de texto -> {es, en};  elemento -> {atributo: {es, en}}
  let idioma = 'es';
  try { idioma = localStorage.getItem('idioma') === 'en' ? 'en' : 'es'; } catch (e) { /* sin almacenamiento */ }

  function saltear(el) {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (NO.has(e.tagName) || e.translate === false || e.classList.contains('mono')) return true;
    }
    return false;
  }
  function textoNodo(n) {
    const v = n.nodeValue;
    const reg = orig.get(n);
    if (idioma === 'en') {
      if (reg && v === reg.en) return;
      const en = saltear(n.parentElement) ? v : tr(v);
      orig.set(n, { es: v, en });
      if (en !== v) n.nodeValue = en;
    } else if (reg && v === reg.en && reg.en !== reg.es) {
      n.nodeValue = reg.es;
    }
  }
  function atributos(el) {
    let reg = orig.get(el);
    for (const a of ATRS) {
      if (!el.hasAttribute(a)) continue;
      const v = el.getAttribute(a);
      const r = reg && reg[a];
      if (idioma === 'en') {
        if (r && v === r.en) continue;
        const en = saltear(el) ? v : tr(v);
        if (!reg) { reg = {}; orig.set(el, reg); }
        reg[a] = { es: v, en };
        if (en !== v) el.setAttribute(a, en);
      } else if (r && v === r.en && r.en !== r.es) {
        el.setAttribute(a, r.es);
      }
    }
  }
  function recorrer(raiz) {
    if (raiz.nodeType === 3) { textoNodo(raiz); return; }
    if (raiz.nodeType !== 1) return;
    atributos(raiz);
    const w = document.createTreeWalker(raiz, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) textoNodo(n); else atributos(n);
    }
  }
  const obs = new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === 'characterData') textoNodo(m.target);
      else if (m.type === 'attributes') atributos(m.target);
      else for (const n of m.addedNodes) recorrer(n);
    }
  });
  const conf = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATRS };

  function aplicar() {
    document.documentElement.lang = idioma;
    obs.disconnect();
    recorrer(document.body);
    if (idioma === 'en') obs.observe(document.body, conf);
    for (const b of document.querySelectorAll('#segIdioma button')) b.classList.toggle('on', b.dataset.v === idioma);
    document.dispatchEvent(new CustomEvent('idioma', { detail: idioma }));
  }
  function elegir(l, guardar = true) {
    l = l === 'en' ? 'en' : 'es';
    if (l === idioma) return;
    idioma = l;
    try { localStorage.setItem('idioma', l); } catch (e) { /* nada */ }
    aplicar();
    if (guardar) fetch('/api/preferencias', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idioma: l }) }).catch(() => {});
  }

  // los cuadros de confirmación del navegador también
  const confirmar = window.confirm.bind(window);
  window.confirm = (m) => confirmar(idioma === 'en' ? tr(m) : m);
  const preguntar = window.prompt.bind(window);
  window.prompt = (m, v) => preguntar(idioma === 'en' ? tr(m) : m, v);

  aplicar();
  for (const b of document.querySelectorAll('#segIdioma button')) b.addEventListener('click', () => elegir(b.dataset.v));
  // la elección guardada en el servidor manda (vale para la PC y el iPad)
  fetch('/api/preferencias').then((r) => (r.ok ? r.json() : null)).then((p) => { if (p && p.idioma) elegir(p.idioma, false); }).catch(() => {});

  return { tr, elegir, get idioma() { return idioma; } };
})();
// textos que se dibujan en los canvas
function T(s) { return I18N.idioma === 'en' ? I18N.tr(s) : s; }
