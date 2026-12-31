'use strict';
/* Retimorph — editor */
const $ = (s) => document.querySelector(s);
const CLASE = { 0: 'persona', 1: 'bici', 2: 'auto', 3: 'moto', 5: 'colectivo', 7: 'camión', 8: 'bote', 16: 'perro', 17: 'caballo',
  30: 'esquís', 31: 'snowboard', 32: 'pelota', 36: 'skate', 37: 'surf' };
const TABLAS = new Set([36, 37, 31, 30]);
const ASP = { '9:16': 9 / 16, '4:5': 4 / 5, '1:1': 1, '16:9': 16 / 9 };
const DEF = { modo: 'auto', sujeto: null, zoom_max: 1.3, tam: 0.38, altura: 0.55, suavidad: 1.0, aire: 0.6 };
// deslizadores de la toma: [control, clave, salida, cómo se muestra el valor]
const DESL_TOMA = [['#rngZoom', 'zoom_max', '#oZoom', (v) => v.toFixed(2)], ['#rngTam', 'tam', '#oTam', (v) => v.toFixed(2)],
  ['#rngAlt', 'altura', '#oAlt', (v) => v.toFixed(2)], ['#rngSuav', 'suavidad', '#oSuav', (v) => v.toFixed(1)],
  ['#rngAire', 'aire', '#oAire', (v) => Math.round(v * 100) + ' %']];

const S = {
  sistema: null, p: null, ana: null, muestras: null, tray: null, ed: null,
  fps: 30, W: 1920, H: 1080, paso: 1, cortes: [0, 1], pistas: {}, porToma: [],
  hover: null, mouse: null, drag: null, tomaVista: -1, trabajos: [], guardando: null,
};

const video = $('#video');
const ov = $('#overlay');
const vert = $('#vertical');
const tl = $('#timeline');
const glO = new VistaGL($('#glOrig'));
const glV = new VistaGL(vert);
if (glO.ok) $('#cajaOrig').classList.add('gl');
// alto real de la barra de arriba (cambia si se parte en dos renglones): lo usan la biblioteca y el editor
(function () {
  const barra = document.querySelector('header.barra');
  const poner = () => document.documentElement.style.setProperty('--barra-h', barra.offsetHeight + 'px');
  poner();
  if (window.ResizeObserver) new ResizeObserver(poner).observe(barra);
})();

// ------------------------------------------------------------------ utilidades
async function api(url, opts = {}) {
  const o = Object.assign({ headers: {} }, opts);
  if (o.body && typeof o.body !== 'string' && !(o.body instanceof FormData)) {
    o.body = JSON.stringify(o.body);
    o.headers['Content-Type'] = 'application/json';
  }
  const r = await fetch(url, o);
  if (!r.ok) {
    let m = r.statusText;
    try { const j = await r.json(); m = j.detail || m; } catch (e) { /* nada */ }
    throw new Error(m);
  }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
}
let toastT = null;
function toast(msg, mal) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'ver' + (mal ? ' mal' : '');
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.className = ''; }, mal ? 6000 : 2600);
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, u) => a + (b - a) * u;
function fmt(t) {
  if (t == null || !isFinite(t)) return '–';
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
}
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function mostrar(v) {
  for (const id of ['vistaInicio', 'vistaCorreccion', 'vistaEditor', 'vistaSecuencia']) $('#' + id).hidden = (id !== v);
  document.body.classList.toggle('en-editor', v === 'vistaEditor');
  if (v === 'vistaEditor') requestAnimationFrame(redibujarEditor);
  if (v !== 'vistaSecuencia' && typeof cerrarPop === 'function') cerrarPop();
}
function idCorto(gid) { return gid % 10000; }
function nombreSujeto(gid) {
  const p = S.pistas[gid];
  return (p ? (CLASE[p.clase] || 'objeto') : 'sujeto') + ' ' + idCorto(gid);
}

// ------------------------------------------------------------------ tiempo / tomas / recuadro
const nCuadros = () => (S.ana ? S.ana.cuadros : 1);
function cuadroActual() { return clamp(Math.floor(video.currentTime * S.fps + 1e-3), 0, nCuadros() - 1); }
function irA(f) { video.currentTime = (clamp(f, 0, nCuadros() - 1) + 0.3) / S.fps; }
function irATiempo(t) { irA(Math.floor(t * S.fps)); }
function tomaDe(f) {
  const c = S.cortes;
  let lo = 0, hi = c.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= f) lo = m; else hi = m - 1; }
  return lo;
}
function tramo(si) {
  const ns = S.muestras ? S.muestras.length : 1;
  const ka = Math.ceil(S.cortes[si] / S.paso);
  let kb = Math.min(ns, Math.ceil(S.cortes[si + 1] / S.paso));
  if (kb <= ka) kb = ka + 1;
  return [Math.min(ka, ns - 1), Math.min(kb, ns)];
}
function recuadro(f) {
  const tr = S.tray;
  const si = tomaDe(Math.floor(f));
  const [ka, kb] = tramo(si);
  const p = clamp(f / S.paso, ka, kb - 1);
  const i0 = Math.floor(p), i1 = Math.min(i0 + 1, kb - 1), u = p - i0;
  const cw = lerp(tr.cw[i0], tr.cw[i1], u) * S.W;
  return { cx: lerp(tr.cx[i0], tr.cx[i1], u) * S.W, cy: lerp(tr.cy[i0], tr.cy[i1], u) * S.H, cw, ch: cw / tr.asp,
    k: clamp(Math.round(p), ka, kb - 1), si };
}
// ------------------------------------------------------------------ perspectiva al reencuadrar (misma cuenta que geometria.py)
// El recuadro se toma del cuadro "des-estirado" a lo ancho: cada columna del recuadro viene de una columna del video
// corregido (las filas no cambian). Devuelve los vértices de una malla en píxeles del espacio corregido (S.W x S.H).
const MALLA_NX = 32, MALLA_NY = 48;
function interpTabla(xs, ys, x) {  // xs creciente
  const n = xs.length - 1;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n]) return ys[n] + (x - xs[n]) * (ys[n] - ys[n - 1]) / Math.max(xs[n] - xs[n - 1], 1e-9);
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  const w = (x - xs[lo]) / Math.max(xs[hi] - xs[lo], 1e-9);
  return ys[lo] * (1 - w) + ys[hi] * w;
}
// gran angular vertical (misma cuenta que motor/ojo.py): la escena se aleja sin deformar el centro, el cielo y el piso
// se estiran hacia los bordes para llenar el alto y los costados se comprimen
const OJO = { REPARTO: 0.555 };
const ojoCache = {};
function ojoBisec(f, valor, lo, hi) {
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (f(m) < valor) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
function ojoParams(K) {
  const clave = K.toFixed(4);
  if (ojoCache[clave]) return ojoCache[clave];
  const m = Math.pow(K, OJO.REPARTO);
  const a = ojoBisec((q) => Math.tan(q) / q, K / m, 1e-6, Math.PI / 2 - 1e-6);
  const b = ojoBisec((q) => q / Math.atan(q), m, 1e-6, 60);
  return (ojoCache[clave] = { m, a, b });
}
function ojoCurva(u, v, P) {
  return [P.m * Math.tan(P.a * u) / P.a, Math.atan(P.b * v) / Math.atan(P.b)];
}
function kxEn(f) {
  const K = S.tray && S.tray.kx;
  if (!K || !K.length) return 1;
  const q = f / S.tray.paso, i = clamp(Math.floor(q), 0, K.length - 1), j = Math.min(i + 1, K.length - 1), w = clamp(q - i, 0, 1);
  return K[i] * (1 - w) + K[j] * w;
}
// malla del recuadro cuando no es un rectángulo plano: perspectiva, gran angular vertical o las dos cosas
function mallaPersp(r, f) {
  const P = S.tray && S.tray.persp;
  const K = kxEn(f);
  const ojo = K > 1.0005;
  const M = window.mallaVertices ? mallaVertices(MALLA_NX, MALLA_NY) : null;  // deformación con puntos
  if (!P && !ojo && !M) return null;
  let col;  // posición normalizada (medio recuadro) -> columna del espacio corregido
  if (P) {
    let z = 1;
    if (P.zoom) { const q = f / P.zoom.paso, i = Math.min(Math.max(Math.floor(q), 0), P.zoom.z.length - 1), j = Math.min(i + 1, P.zoom.z.length - 1), w = Math.min(Math.max(q - i, 0), 1); z = P.zoom.z[i] * (1 - w) + P.zoom.z[j] * w; }
    const W = P.W, Wc = P.Wc, a = P.a, p = P.p;
    const Gp = P.G.map((g, i) => (1 - p) * P.X[i] + p * g);
    const cAr = (u) => {  // corregido -> virtual (deshace el estirado 4:3 -> 16:9)
      if (a == null) return u;
      const y = (u - Wc / 2) / (Wc / 2);
      let x = y;
      for (let k = 0; k < 6; k++) x -= (x * (a + (1 - a) * x * x) - y) / (a + 3 * (1 - a) * x * x);
      return W / 2 + x * W / 2;
    };
    const rAc = (xr) => { if (a == null) return xr; const x = (xr - W / 2) / (W / 2); return Wc / 2 + x * (a + (1 - a) * x * x) * Wc / 2; };
    const aRemap = (u) => { const x = (cAr(u) - W / 2) / z; return Math.sign(x) * interpTabla(P.X, Gp, Math.abs(x)); };
    const deRemap = (g) => rAc(W / 2 + Math.sign(g) * interpTabla(Gp, P.X, Math.abs(g)) * z);
    const wg = r.cw * P.kx0 / z, wk = wg * K;  // el recuadro ancho (con gran angular) tiene que entrar entero
    const g0 = aRemap(0), g1 = aRemap(Wc);
    let cg = aRemap(r.cx);
    cg = g1 - g0 > wk ? Math.min(Math.max(cg, g0 + wk / 2), g1 - wk / 2) : (g0 + g1) / 2;
    col = (x) => deRemap(cg + x * wg / 2);
  } else {
    col = (x) => r.cx + x * r.cw / 2;
  }
  const O = ojo ? ojoParams(K) : null;
  const pts = new Float64Array((MALLA_NX + 1) * (MALLA_NY + 1) * 2);
  for (let j = 0; j <= MALLA_NY; j++) {
    const v = j / MALLA_NY * 2 - 1;
    for (let i = 0; i <= MALLA_NX; i++) {
      const u = i / MALLA_NX * 2 - 1;
      const k = (j * (MALLA_NX + 1) + i) * 2;
      const mu = M ? M[k] : u, mv = M ? M[k + 1] : v;
      const [x, y] = O ? ojoCurva(mu, mv, O) : [mu, mv];
      pts[k] = col(x);
      pts[k + 1] = r.cy + y * r.ch / 2;
    }
  }
  return pts;
}

function cfgToma(si) { return Object.assign({}, DEF, (S.ed.tomas || {})[si] || {}); }
function setCfgToma(si, cambios) {
  S.ed.tomas = S.ed.tomas || {};
  S.ed.tomas[si] = Object.assign({}, (S.ed.tomas[si] || {}), cambios);
  guardar();
}

// ------------------------------------------------------------------ perspectiva del recuadro
function perspActual() {
  const pe = S.ed.perspectiva || {};
  return { activo: pe.activo == null ? !!(S.tray && S.tray.lente) : !!pe.activo, intensidad: pe.intensidad == null ? 1 : +pe.intensidad,
    fov: pe.fov == null ? 100 : +pe.fov };
}
function mostrarPersp() {
  const pe = perspActual();
  const conLente = !!(S.tray && S.tray.lente);
  $('#chkPersp').checked = pe.activo;
  $('#boxPersp').hidden = !pe.activo;
  $('#rngPersp').value = pe.intensidad;
  $('#oPersp').textContent = Math.round(pe.intensidad * 100) + ' %';
  $('#rngFovP').value = pe.fov;
  $('#oFovP').textContent = Math.round(pe.fov) + '°';
  $('#lblFov').hidden = conLente;
  $('#txtFov').hidden = conLente || !pe.activo;
}
function cambiarPersp(cambios) {
  S.ed.perspectiva = Object.assign(perspActual(), cambios);
  mostrarPersp();
  guardar();
}
$('#chkPersp').onchange = (e) => cambiarPersp({ activo: e.target.checked });
$('#rngPersp').oninput = (e) => cambiarPersp({ intensidad: +e.target.value });
$('#rngFovP').oninput = (e) => cambiarPersp({ fov: +e.target.value });

// ------------------------------------------------------------------ gran angular vertical
function ojoActual() {
  const o = S.ed.ojo || {};
  return { activo: !!o.activo, cantidad: o.cantidad == null ? 0.73 : +o.cantidad };
}
function salidaMasAngosta() {
  const asp = { '9:16': 9 / 16, '4:5': 4 / 5, '1:1': 1, '4:3': 4 / 3, '16:9': 16 / 9 }[S.ed.aspecto || '9:16'] || 9 / 16;
  return S.W && S.H ? asp < S.W / S.H - 1e-3 : true;
}
function mostrarOjo() {
  const o = ojoActual();
  const sirve = salidaMasAngosta();
  $('#chkOjo').checked = o.activo;
  $('#chkOjo').disabled = !sirve;
  $('#boxOjo').hidden = !o.activo || !sirve;
  $('#rngOjo').value = o.cantidad;
  $('#oOjo').textContent = Math.round(o.cantidad * 100) + ' %';
  $('#txtOjo').hidden = sirve;
}
function cambiarOjo(cambios) {
  S.ed.ojo = Object.assign(ojoActual(), cambios);
  if (S.ed.ojo.activo) S.ed.ojo.cantidad = Math.max(0.05, S.ed.ojo.cantidad);
  mostrarOjo();
  guardar();
}
$('#chkOjo').onchange = (e) => cambiarOjo({ activo: e.target.checked });
$('#rngOjo').oninput = (e) => cambiarOjo({ cantidad: +e.target.value });

// ------------------------------------------------------------------ transiciones entre tramos del montaje
const NOMBRE_TRANS = { fundido: 'Fundido cruzado', negro: 'Fundido a negro', blanco: 'Fundido a blanco', barrido: 'Barrido' };
function transActual() { const t = (S.ed && S.ed.transiciones) || {}; return { tipo: t.tipo || 'corte', dur: +(t.dur || 0.5) }; }
function mostrarTrans() { const t = transActual(); $('#selTrans').value = t.tipo; $('#selTransDur').value = String(t.dur); $('#selTransDur').disabled = t.tipo === 'corte'; }
$('#selTrans').onchange = () => { S.ed.transiciones = { tipo: $('#selTrans').value, dur: +$('#selTransDur').value }; mostrarTrans(); guardar(); };
$('#selTransDur').onchange = $('#selTrans').onchange;
// vista previa: los fundidos a negro o blanco se ven; el cruzado y el barrido se marcan (necesitan dos videos a la vez)
function vistaTransicion() {
  const velo = $('#velo'), marca = $('#marcaTrans');
  velo.hidden = true; marca.hidden = true;
  if (!window.inicios || !S.ed.montaje || S.ed.montaje.length < 2) return;
  const P = inicios(), p = progActual(), L = S.ed.montaje.map((x) => x.b - x.a);
  for (let j = 1; j < P.length - 1; j++) {
    const t = transEfectiva(j);
    if (t.tipo === 'corte') continue;
    const h = Math.min(t.dur * S.fps / 2, L[j - 1] / 2, L[j] / 2);
    if (h >= 0.5 && Math.abs(p - P[j]) < h) {
      const al = (p - (P[j] - h)) / (2 * h);
      if (t.tipo === 'negro' || t.tipo === 'blanco') {
        velo.hidden = false;
        velo.style.background = t.tipo === 'negro' ? '#000' : '#fff';
        velo.style.opacity = String(1 - Math.abs(1 - 2 * al));
      } else {
        marca.hidden = false;
        marca.textContent = NOMBRE_TRANS[t.tipo] + ' · se ve en el render';
      }
      return;
    }
  }
}

// ------------------------------------------------------------------ pestañas del panel (Encuadre · Color · Exportar)
function pestana(p) {
  document.body.dataset.etapa = p;
  const tx = (typeof ETAPA_TXT !== 'undefined' && ETAPA_TXT[p]) || ['', ''];
  $('#etTit').textContent = tx[0]; $('#etSub').textContent = tx[1];
  for (const el of document.querySelectorAll('#panelEditor [data-pestana]')) el.hidden = el.dataset.pestana !== p;
  document.body.classList.toggle('pest-color', p === 'color');
  $('#filtros').hidden = p !== 'color';
  try { localStorage.setItem('reencuadre.pestana', p); } catch (e) { /* sin almacenamiento */ }
  if (S.ed) requestAnimationFrame(redibujarEditor);
  if (window.pintarEtapas) pintarEtapas();
  $('#inspCuerpo').scrollTop = 0;
  for (const x of document.querySelectorAll('#inspRiel [data-p]')) x.classList.toggle('on', x.dataset.p === p);
}
// en la pestaña Exportar se ve cuánto falta del render aunque estés en otra
function marcarPestanaExportar() {
  const j = S.trabajos.find((x) => x.tipo === 'render' && (x.estado === 'corriendo' || x.estado === 'en cola'));
  const b = $('#badgeExp');
  b.hidden = !j;
  if (j) b.textContent = j.pausado ? '⏸' : Math.round(100 * j.progreso) + ' %';
}

// ------------------------------------------------------------------ guardar edición (con espera corta)
function guardar() {
  clearTimeout(S.guardando);
  S.guardando = setTimeout(async () => {
    try {
      S.tray = await api('/api/proyectos/' + S.p.id + '/edicion', { method: 'PUT', body: S.ed });
      dibujarTimeline();
    } catch (e) { toast('No se pudo guardar: ' + e.message, true); }
  }, 180);
  actualizarPanelToma(true);
  dibujarTimeline();
}

// ------------------------------------------------------------------ inicio
async function init() {
  try {
    S.sistema = await api('/api/sistema');
    const g = S.sistema.gpu;
    const chip = $('#chipGpu');
    const hayGpu = g.gpu || g.cuda;
    chip.textContent = (hayGpu ? ('GPU: ' + g.nombre) : 'Sin GPU (CPU, lento)') + ' · v' + S.sistema.version;
    chip.className = 'chip ' + (hayGpu ? 'ok' : 'mal');
    if (!hayGpu && g.motivo) {
      const instalada = S.sistema.instalada;
      const arreglos = {
        torch_sin_cuda: instalada ? 'PyTorch quedó instalado sin CUDA. Cerrá la app y corré el instalador nuevo (o «Reparar instalación» del menú Inicio).'
                                  : 'PyTorch quedó instalado sin CUDA. En Pinokio: Reset y después Install.',
        driver: 'PyTorch tiene CUDA pero no ve la placa: actualizá el driver de NVIDIA (hoy ' + (g.driver || '?') + ') y reiniciá la PC.',
        rosetta: 'Python quedó instalado en versión Intel (Rosetta) y así no puede usar la GPU del chip Apple. Reinstalá la app.',
        mps_no_disponible: 'PyTorch no puede usar la GPU del chip Apple (Metal). Actualizá macOS y reinstalá la app.',
      };
      const arreglo = arreglos[g.motivo] || arreglos.driver;
      chip.textContent = 'Sin GPU: ' + g.placa + ' sin usar · v' + S.sistema.version;
      chip.title = arreglo + '  [torch ' + (g.torch || '?') + ']';
      toast(g.placa + ' no se está usando. ' + arreglo, true);
    } else if (!hayGpu) {
      chip.title = (g.forzado_cpu ? 'Forzado a procesador (REENCUADRE_GPU=cpu).' : 'No encontré una GPU compatible: todo corre en el procesador.') +
        (g.torch ? '  [torch ' + g.torch + ']' : '');
    } else if (g.tipo === 'apple') {
      chip.title = 'La IA (seguimiento, optical flow, 4K) corre en la GPU del chip Apple con Metal; el video se exporta con VideoToolbox.';
    }
    const enc = S.sistema.encoders;
    const forms = S.sistema.formatos.filter(([k]) => k === 'h264' ||
      (k === 'h265_10' && (enc.includes('hevc_nvenc_10') || enc.includes('hevc_videotoolbox_10') || enc.includes('libx265_10'))) ||
      (k === 'prores_hq' && (enc.includes('prores_ks') || enc.includes('prores_videotoolbox'))) || (k === 'prores_4444' && enc.includes('prores_ks')));
    $('#selFormato').innerHTML = forms.map(([k, n]) => `<option value="${k}">${n}${k === 'h264' ? ' (.mp4, el más compatible)' : k === 'h265_10' ? ' (.mp4)' : ' (.mov, para editar)'}</option>`).join('');
    opcionesEncoder();
    if (window.initColorSistema) initColorSistema(S.sistema);
  } catch (e) { toast('No hay conexión con el servidor: ' + e.message, true); }
  await cargarProyectos();
  await cargarEntrada();
  const id = location.hash.slice(1);
  if (id.startsWith('sec:')) await abrirSecuencia(id.slice(4)).catch(() => mostrar('vistaInicio'));
  else if (id) await abrir(id).catch(() => mostrar('vistaInicio'));
  else mostrar('vistaInicio');
  cargarSalidas();
  pollTrabajos();
  requestAnimationFrame(loop);
}

async function cargarProyectos() {
  const ps = await api('/api/proyectos').catch(() => []);
  const sel = $('#selProyecto');
  sel.innerHTML = '<option value="">— Proyectos —</option>' + ps.map((p) => `<option value="${p.id}">${esc(p.nombre)}${p.estado !== 'listo' ? ' (sin analizar)' : ''}</option>`).join('');
  if (S.p) sel.value = S.p.id;
}

// ------------------------------------------------------------------ abrir proyecto
async function abrir(id, forzarCorreccion) {
  const p = await api('/api/proyectos/' + id);
  S.p = p;
  S.abriendo = id;  // el cambio de #hash que sigue no tiene que volver a abrirlo
  setTimeout(() => { if (S.abriendo === id) S.abriendo = null; }, 1500);
  location.hash = id;
  $('#selProyecto').value = id;
  $('#btnBorrar').hidden = false;
  $('#btnCorreccion').hidden = false;
  S.W = p.info.ancho; S.H = p.info.alto; S.fps = p.info.fps;
  if (p.estado !== 'listo' || forzarCorreccion) { video.pause(); mostrarCorreccion(); return; }
  S.ana = p.analisis;
  const geo = S.ana.geo || {};
  S.W = geo.ancho || S.W; S.H = geo.alto || S.H;
  $('#avisoCorr').hidden = !p.correccion_cambiada;
  etiquetaOriginal();
  S.paso = S.ana.paso;
  S.cortes = S.ana.cortes;
  S.pistas = {};
  for (const t of S.ana.pistas) S.pistas[t.id] = t;
  S.porToma = S.cortes.slice(0, -1).map(() => []);
  for (const t of S.ana.pistas) if (S.porToma[t.toma] && !TABLAS.has(t.clase)) S.porToma[t.toma].push(t);
  for (const l of S.porToma) l.sort((a, b) => peso(b) - peso(a));
  S.ed = Object.assign({ aspecto: '9:16', tomas: {}, cambios: [], anclas: [], recortes: [] }, p.edicion || {});
  if (window.initColorProyecto) initColorProyecto();
  if (!S.ed.velocidad) S.ed.velocidad = { puntos: [], curva: 'suave' };
  S.muestras = await api('/api/proyectos/' + id + '/muestras');
  S.tray = await api('/api/proyectos/' + id + '/trayectoria');
  mostrarPersp();
  mostrarOjo();
  if (window.iniciarMalla) iniciarMalla();
  mostrarTrans();
  $('#cajaOrig').style.aspectRatio = S.W + ' / ' + S.H;
  video.src = '/api/proyectos/' + id + '/proxy.mp4';
  S.tomaVista = -1;
  if (window.initMontaje) initMontaje();
  marcarSeg('#segAspecto', S.ed.aspecto);
  $('#lblRep').textContent = S.ana.repetidos ? '(' + S.ana.repetidos + ' cuadros repetidos)' : '(no se detectaron)';
  mostrar('vistaEditor');
  ajustarVertical();
  actualizarPanelToma(true);
  dibujarTimeline();
  if (window.etiquetaVelocidad) etiquetaVelocidad();
  renderTrabajos();
}
function peso(t) { return t.n * (0.2 + Math.sqrt(t.area)) * (1 + 2 * t.tabla) * (0.5 + t.centro); }

function descripcionVideo(i) {
  const extra = [];
  if (i.bits > 8) extra.push(i.bits + ' bits');
  if (i.croma && i.croma !== '420') extra.push('4:' + i.croma.slice(1, 2) + ':' + i.croma.slice(2));
  if (i.hdr) extra.push(i.hdr.toUpperCase());
  return `${i.ancho}x${i.alto} · ${i.fps.toFixed(2)} fps · ${fmt(i.duracion)} · ${i.codec}${extra.length ? ' · ' + extra.join(' · ') : ''}${i.audio ? ' · con audio' : ''}`;
}

// ------------------------------------------------------------------ dibujo
function ajustarCanvas(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
}
// área de visualización: el original y el resultado lo más grandes posible en el espacio que queda (los dos se dibujan
// del mismo video, así que van siempre sincronizados). Con "ampliar", uno ocupa todo y el otro queda chico en la esquina.
const VIS = { amp: '' };
function ajustarVertical() {
  const asp = ASP[S.ed ? S.ed.aspecto : '9:16'] || 9 / 16;
  const zona = $('#visorVistas');
  const ro = (S.W || 16) / (S.H || 9);
  // en pantallas angostas (una columna) el alto no viene dado: se usa hasta ~64 % de la ventana y la zona se ajusta al contenido
  const apilado = window.matchMedia('(max-width: 1100px), (max-height: 600px)').matches;
  const W = zona.clientWidth, H = (apilado ? Math.min(innerHeight * 0.64, 620) : zona.clientHeight) - 30;  // 30 = título de cada vista
  if (W < 60 || H < 60) return;
  const gap = 14;
  // el título de cada vista (con el selector de formato) también ocupa: el ancho mínimo de cada figura
  const minCab = (sel) => { const c = $(sel); let w = 0, n = 0; for (const x of c.children) if (!x.classList.contains('espacio')) { w += x.offsetWidth; n++; } return w + 8 * Math.max(0, n - 1) + 16; };
  const vv = $('#vvVert');
  vv.classList.remove('compacta');
  let capV = VIS.amp === 'orig' ? 0 : minCab('#vvVert .vv-cab');
  vv.classList.add('compacta');
  const capVc = VIS.amp === 'orig' ? 0 : minCab('#vvVert .vv-cab');  // sin la palabra «Resultado»
  vv.classList.remove('compacta');
  const capO = VIS.amp === 'vert' ? 0 : minCab('#vvOrig .vv-cab');
  let wo, ho, wv, hv;
  if (VIS.amp === 'orig') {
    ho = Math.min(H, W / ro); wo = ho * ro;
    hv = Math.min(H * 0.42, 320); wv = hv * asp;
    if (wv > W * 0.3) { wv = W * 0.3; hv = wv / asp; }
  } else if (VIS.amp === 'vert') {
    hv = Math.min(H, W / asp); wv = hv * asp;
    wo = Math.min(W * 0.3, 440); ho = wo / ro;
    if (ho > H * 0.42) { ho = H * 0.42; wo = ho * ro; }
  } else {
    // el resultado usa todo el alto (hasta ~40 % del ancho si es vertical); el original, lo que queda
    wv = Math.min(H * asp, (W - gap) * (asp < 1 ? 0.4 : 0.5)); hv = wv / asp;
    wo = Math.min(W - gap - Math.max(wv, capV), H * ro); ho = wo / ro;
    if (ho < hv * 0.5 && asp < 1) {  // ventana angosta: se reparte para que el original no quede chiquito
      const h = Math.min(H, (W - gap) / (ro + asp));
      wo = h * ro; ho = h; wv = h * asp; hv = h;
      if (wv < capV) { vv.classList.add('compacta'); capV = capVc; }
      if (wv < capV) wo = Math.min(wo, W - gap - capV), ho = wo / ro;
    }
    wo = Math.max(wo, Math.min(capO, W - gap - Math.max(wv, capV))); ho = wo / ro;
  }
  const po = $('#cajaOrig');
  zona.style.height = apilado ? Math.round((VIS.amp === 'orig' ? ho : VIS.amp === 'vert' ? hv : Math.max(ho, hv)) + 32) + 'px' : '';
  po.style.width = Math.round(wo) + 'px'; po.style.height = Math.round(ho) + 'px';
  vert.style.width = Math.round(wv) + 'px'; vert.style.height = Math.round(hv) + 'px';
}
// ------------------------------------------------------------------ original sin corregir
// Con corrección (lente, estabilización, estirado) la vista previa del editor ya viene corregida: se llama
// «Corregido», y «Sin corregir» muestra el cuadro actual tal como salió de la cámara. Es un cuadro suelto que arma
// la PC (como en la pantalla de Corrección): no hace falta otra vista previa ni más análisis.
const SC = { on: false, pedido: 0, reloj: null };
function etiquetaOriginal() {
  const corr = !!(S.ana && S.ana.geo && S.ana.geo.corregido);
  const tit = $('#vvOrig .vv-tit');
  tit.textContent = corr ? 'Corregido' : 'Original';
  if (corr) tit.title = 'La vista previa ya tiene aplicada la corrección (lente, estabilización, estirado). «Sin corregir» muestra el cuadro tal como salió de la cámara.';
  else tit.removeAttribute('title');
  $('#btnSinCorr').hidden = !corr;
  sinCorregir(false);
}
function sinCorregir(on) {
  SC.on = !!on && !$('#btnSinCorr').hidden;
  $('#btnSinCorr').classList.toggle('on', SC.on);
  $('#btnSinCorr').setAttribute('aria-pressed', String(SC.on));
  if (!SC.on) {
    SC.pedido++;
    $('#imgSinCorr').hidden = true;
    $('#lblSinCorr').hidden = true;
    return;
  }
  if (window.detener) detener();
  pedirSinCorregir();
}
function pedirSinCorregir() {
  if (!SC.on || !S.p) return;
  const n = ++SC.pedido;
  const w = Math.max(320, Math.min(1920, Math.round($('#cajaOrig').clientWidth * (window.devicePixelRatio || 1))));
  const lbl = $('#lblSinCorr');
  lbl.hidden = false;
  lbl.textContent = 'Cargando el cuadro sin corregir…';
  const img = new Image();
  img.onload = () => {
    if (n !== SC.pedido || !SC.on) return;
    $('#imgSinCorr').src = img.src;
    $('#imgSinCorr').hidden = false;
    lbl.textContent = 'Sin corregir';
  };
  img.onerror = () => { if (n === SC.pedido) lbl.textContent = 'No se pudo leer el cuadro original'; };
  img.src = `/api/proyectos/${S.p.id}/vista.jpg?t=${(cuadroActual() / S.fps).toFixed(4)}&antes=1&ancho=${w}`;
}
$('#btnSinCorr').onclick = () => sinCorregir(!SC.on);
video.addEventListener('seeked', () => {
  if (!SC.on || (window.reproduciendo && reproduciendo())) return;
  clearTimeout(SC.reloj);
  SC.reloj = setTimeout(pedirSinCorregir, 120);
});
video.addEventListener('play', () => { if (SC.on) sinCorregir(false); });

function redibujarEditor() {
  if ($('#vistaEditor').hidden || !S.ed) return;
  ajustarVertical();
  if (window.dibujarTimeline) dibujarTimeline();
  if (window.dibujarVelocidad) dibujarVelocidad();
}
function ampliar(cual) {
  VIS.amp = VIS.amp === cual ? '' : cual;
  const z = $('#visorVistas');
  z.classList.toggle('amp-orig', VIS.amp === 'orig');
  z.classList.toggle('amp-vert', VIS.amp === 'vert');
  $('#btnAmpOrig').title = VIS.amp === 'orig' ? 'Volver a ver los dos iguales (Esc)' : 'Ampliar el original (tecla 1). El resultado sigue a la vista, chico y sincronizado. Esc vuelve.';
  $('#btnAmpVert').title = VIS.amp === 'vert' ? 'Volver a ver los dos iguales (Esc)' : 'Ampliar el resultado (tecla 2). El original sigue a la vista, chico y sincronizado. Esc vuelve.';
  ajustarVertical();
}
$('#btnAmpOrig').onclick = () => ampliar('orig');
$('#btnAmpVert').onclick = () => ampliar('vert');
vert.addEventListener('dblclick', () => ampliar('vert'));
// inspector: se puede ocultar (los videos crecen) y volver desde el riel
function verInspector(si, p) {
  $('#vistaEditor').classList.toggle('sin-insp', !si);
  $('#inspRiel').hidden = si;
  try { localStorage.setItem('ed.insp', si ? '1' : '0'); } catch (e) { /* nada */ }
  if (p) pestana(p);
  requestAnimationFrame(redibujarEditor);
}
$('#btnPlegInsp').onclick = () => verInspector(false);
$('#inspRiel').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) verInspector(true, b.dataset.p); });
// paneles que se pliegan: el montaje, la velocidad y cada bloque del inspector (queda guardado)
function plegar(el, clase, clave, plegado, btn) {
  el.classList.toggle(clase, plegado);
  if (btn) { btn.textContent = plegado ? '▸' : '▾'; btn.setAttribute('aria-expanded', String(!plegado)); }
  try { localStorage.setItem(clave, plegado ? '1' : '0'); } catch (e) { /* nada */ }
  requestAnimationFrame(redibujarEditor);
}
function leerPlegado(clave, def) { try { const v = localStorage.getItem(clave); return v === null ? def : v === '1'; } catch (e) { return def; } }
$('#btnPlegMontaje').onclick = () => plegar($('#edMontaje'), 'plegado-mont', 'ed.plegMontaje', !$('#edMontaje').classList.contains('plegado-mont'), $('#btnPlegMontaje'));
$('#btnPlegVel').onclick = () => plegar($('#panelVel'), 'plegado', 'ed.plegVel', !$('#panelVel').classList.contains('plegado'), $('#btnPlegVel'));
document.addEventListener('click', (e) => {
  const t = e.target.closest('.bloque.plegable > .bloque-tit');
  if (!t || e.target.closest('button, select, input, label')) return;
  const b = t.parentElement;
  if (b.id) plegar(b, 'plegado', 'ed.pleg.' + b.id, !b.classList.contains('plegado'));
});
(function () {
  plegar($('#edMontaje'), 'plegado-mont', 'ed.plegMontaje', leerPlegado('ed.plegMontaje', false), $('#btnPlegMontaje'));
  // en pantallas bajas la velocidad arranca plegada (hasta que la abras)
  plegar($('#panelVel'), 'plegado', 'ed.plegVel', leerPlegado('ed.plegVel', window.innerHeight < 860), $('#btnPlegVel'));
  for (const b of document.querySelectorAll('.bloque.plegable[id]')) if (leerPlegado('ed.pleg.' + b.id, false)) b.classList.add('plegado');
  let si = true;
  try { si = localStorage.getItem('ed.insp') !== '0'; } catch (e) { /* nada */ }
  if (!si) verInspector(false);
  if (window.ResizeObserver) {
    let pend = false;
    new ResizeObserver(() => {
      if (pend) return;
      pend = true;
      requestAnimationFrame(() => { pend = false; redibujarEditor(); });
    }).observe($('#vistaEditor'));
  }
})();

// ayudas flotantes («Cómo se usa», «Atajos»): una abierta por vez, ubicada dentro de la ventana; un clic afuera la cierra
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d.classList || !d.classList.contains('ayuda-flot') || !d.open) return;
  for (const x of document.querySelectorAll('details.ayuda-flot[open]')) if (x !== d) x.open = false;
  const box = d.querySelector(':scope > div');
  if (!box) return;
  box.style.position = 'fixed'; box.style.right = 'auto'; box.style.bottom = 'auto'; box.style.left = '0px'; box.style.top = '0px';
  const r = d.querySelector('summary').getBoundingClientRect(), bw = box.offsetWidth, bh = box.offsetHeight;
  let y = r.top - bh - 8;
  if (y < 8) y = r.bottom + 8;
  box.style.left = Math.max(8, Math.min(r.right - bw, innerWidth - bw - 8)) + 'px';
  box.style.top = Math.max(8, Math.min(y, innerHeight - bh - 8)) + 'px';
}, true);
document.addEventListener('mousedown', (e) => {
  for (const x of document.querySelectorAll('details.ayuda-flot[open]')) if (!x.contains(e.target)) x.open = false;
});
document.addEventListener('scroll', () => { for (const x of document.querySelectorAll('details.ayuda-flot[open]')) x.open = false; }, true);

// tooltips propios: aparecen enseguida, se leen mejor y respetan el idioma (toman el title de cada control)
(function () {
  if (!window.matchMedia || !matchMedia('(hover: hover)').matches) return;
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  let el = null, txt = '', reloj = null;
  const quitar = () => {
    clearTimeout(reloj);
    tip.classList.remove('ver');
    if (el && !el.hasAttribute('title') && txt) el.setAttribute('title', txt);
    el = null; txt = '';
  };
  document.addEventListener('mouseover', (e) => {
    if (el && el.contains(e.target)) return;
    const x = e.target.closest('[title]');
    quitar();
    if (!x || x.closest('#menuCtx')) return;
    const t = x.getAttribute('title');
    if (!t || !t.trim()) return;
    el = x; txt = t;
    x.removeAttribute('title');
    reloj = setTimeout(() => {
      if (el !== x || !document.body.contains(x)) return;
      tip.textContent = txt;
      tip.style.left = '0px'; tip.style.top = '0px';
      tip.classList.add('ver');
      const r = x.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
      let y = r.bottom + 8;
      if (y + th > innerHeight - 6) y = r.top - th - 8;
      tip.style.left = Math.max(6, Math.min(r.left + r.width / 2 - tw / 2, innerWidth - tw - 6)) + 'px';
      tip.style.top = Math.max(6, y) + 'px';
    }, 380);
  });
  document.addEventListener('mousedown', quitar, true);
  document.addEventListener('scroll', quitar, true);
  window.addEventListener('blur', quitar);
  document.addEventListener('mouseleave', quitar);
})();

function recuadroVisible() {
  const f = video.currentTime * S.fps;
  const r = recuadro(Math.min(f, nCuadros() - 1));
  if (S.drag && S.drag.activo) { r.cx = clamp(S.drag.cx, r.cw / 2, S.W - r.cw / 2); r.cy = clamp(S.drag.cy, r.ch / 2, S.H - r.ch / 2); }
  return r;
}

function dibujarOverlay(r) {
  ajustarCanvas(ov);
  const c = ov.getContext('2d');
  const s = ov.width / S.W;
  c.clearRect(0, 0, ov.width, ov.height);
  // sombra fuera del recuadro
  c.save();
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.beginPath();
  c.rect(0, 0, ov.width, ov.height);
  const contorno = contornoPersp(r);
  if (contorno) { trazar(c, contorno, s); } else c.rect((r.cx - r.cw / 2) * s, (r.cy - r.ch / 2) * s, r.cw * s, r.ch * s);
  c.fill('evenodd');
  c.restore();
  if ($('#chkSujetos').checked && S.muestras[r.k]) {
    const sel = S.tray.sel[r.k];
    c.font = Math.round(12 * (window.devicePixelRatio || 1)) + 'px system-ui';
    for (const d of S.muestras[r.k]) {
      const [gid, cls, , x1, y1, x2, y2] = d;
      if (TABLAS.has(cls)) continue;
      const on = gid === sel, hv = gid === S.hover;
      c.lineWidth = (on || hv ? 3 : 1.2) * (window.devicePixelRatio || 1);
      c.strokeStyle = hv ? '#ffd166' : on ? COL.acento : 'rgba(255,255,255,0.55)';
      c.strokeRect(x1 * s, y1 * s, (x2 - x1) * s, (y2 - y1) * s);
      if (on || hv || (x2 - x1) * s > 26) {
        const txt = T((CLASE[cls] || '') + ' ' + idCorto(gid));
        const tw = c.measureText(txt).width + 8;
        c.fillStyle = on ? COL.acento : hv ? '#ffd166' : 'rgba(0,0,0,0.6)';
        c.fillRect(x1 * s, y1 * s - 16 * (window.devicePixelRatio || 1), tw, 16 * (window.devicePixelRatio || 1));
        c.fillStyle = on || hv ? '#06110c' : '#fff';
        c.fillText(txt, x1 * s + 4, y1 * s - 4 * (window.devicePixelRatio || 1));
      }
    }
  }
  c.lineWidth = 2 * (window.devicePixelRatio || 1);
  c.strokeStyle = COL.cianVivo;
  if (S.drag && S.drag.activo) c.setLineDash([8, 6]);
  if (contorno) { c.beginPath(); trazar(c, contorno, s); c.stroke(); } else c.strokeRect((r.cx - r.cw / 2) * s, (r.cy - r.ch / 2) * s, r.cw * s, r.ch * s);
  c.setLineDash([]);
}
// borde del recuadro con perspectiva (en el original se ve curvo: es lo que ve la cámara girada)
function contornoPersp(r) {
  const pts = mallaPersp(r, video.currentTime * S.fps);
  if (!pts) return null;
  const nx = MALLA_NX + 1, out = [];
  const pt = (i, j) => out.push([pts[(j * nx + i) * 2], pts[(j * nx + i) * 2 + 1]]);
  for (let i = 0; i <= MALLA_NX; i++) pt(i, 0);
  for (let j = 1; j <= MALLA_NY; j++) pt(MALLA_NX, j);
  for (let i = MALLA_NX - 1; i >= 0; i--) pt(i, MALLA_NY);
  for (let j = MALLA_NY - 1; j > 0; j--) pt(0, j);
  return out;
}
function trazar(c, puntos, s) {
  puntos.forEach(([x, y], i) => (i ? c.lineTo(x * s, y * s) : c.moveTo(x * s, y * s)));
  c.closePath();
}

let ultimoScope = 0;
function dibujarVertical(r) {
  ajustarCanvas(vert);
  if (!video.videoWidth) return;
  const conColor = !$('#chkSinColor').checked;
  const kx = video.videoWidth / S.W, ky = video.videoHeight / S.H;
  const pts = mallaPersp(r, video.currentTime * S.fps);
  if (pts) {
    const uv = new Float32Array(pts.length);
    for (let i = 0; i < pts.length; i += 2) { uv[i] = pts[i] / S.W; uv[i + 1] = pts[i + 1] / S.H; }
    glV.dibujarMalla(video, uv, MALLA_NX, MALLA_NY, conColor);
  } else {
    glV.dibujar(video, (r.cx - r.cw / 2) * kx, (r.cy - r.ch / 2) * ky, r.cw * kx, r.ch * ky, conColor);
  }
  if (glO.ok) {
    const go = $('#glOrig');
    ajustarCanvas(go);
    glO.dibujar(video, 0, 0, video.videoWidth, video.videoHeight, conColor);
  }
  if (window.dibujarMallaOv) dibujarMallaOv();
  $('#marcaRecorte').hidden = !(window.fueraDelMontaje && fueraDelMontaje());
  vistaTransicion();
  const ahora = performance.now();
  if (S.scope && ahora - ultimoScope > 160) {
    ultimoScope = ahora;
    if (S.scope === 'histo') dibujarHistograma(vert, $('#scope')); else dibujarScope(vert, $('#scope'));
  }
}
// medidor debajo de la vista vertical: histograma (RGB + luminancia) o forma de onda
function elegirScope(v) {
  S.scope = v;
  marcarSeg('#segScope', v);
  $('#scope').hidden = !v;
  try { localStorage.setItem('reencuadre.scope', v); } catch (e) { /* */ }
}
for (const b of document.querySelectorAll('#segScope button')) b.onclick = () => elegirScope(b.dataset.v);
(function () { let v = 'histo'; try { const g = localStorage.getItem('reencuadre.scope'); if (g !== null) v = g; } catch (e) { /* */ } elegirScope(v); })();

let ultimoT = -1;
function loop() {
  if (S.p && S.tray && S.muestras && !$('#vistaEditor').hidden) {
    const t = video.currentTime;
    if (!video.paused && window.avanceMontaje) avanceMontaje();
    if (typeof RP !== 'undefined' && RP.activo) pasoManual();
    const r = recuadroVisible();
    dibujarOverlay(r);
    dibujarVertical(r);
    if (window.actualizarFiltros) actualizarFiltros(r);
    if (t !== ultimoT) {
      ultimoT = t;
      $('#lblTiempo').textContent = (window.progActual ? fmt(progActual() / S.fps) + ' / ' + fmt(largoProg() / S.fps) : fmt(t)) + '  ·  #' + cuadroActual();
      dibujarTimeline();
      if (r.si !== S.tomaVista) { actualizarPanelToma(false); if (window.colorCambioToma) colorCambioToma(r.si); }
    }
  }
  requestAnimationFrame(loop);
}

// ------------------------------------------------------------------ panel de toma
function actualizarPanelToma(forzar) {
  if (!S.ana) return;
  const si = tomaDe(cuadroActual());
  if (!forzar && si === S.tomaVista) return;
  S.tomaVista = si;
  const cfg = cfgToma(si);
  const t0 = S.cortes[si] / S.fps, t1 = S.cortes[si + 1] / S.fps;
  $('#lblToma').textContent = `Toma ${si + 1} de ${S.cortes.length - 1} · ${fmt(t0)}–${fmt(t1)}`;
  marcarSeg('#segModo', cfg.modo);
  $('#boxFijo').hidden = cfg.modo !== 'fijo';
  const [ka, kb] = tramo(si);
  const grid = $('#gridSujetos');
  grid.innerHTML = '';
  const VEHIC = new Set([2, 5, 7, 8]);
  const lista = (S.porToma[si] || []).filter((t) => $('#chkTodos').checked || !VEHIC.has(t.clase));
  if (!lista.length) grid.innerHTML = '<p class="vacio">No se reconocieron sujetos en esta toma.</p>';
  for (const tr of lista.slice(0, 24)) {
    const d = document.createElement('div');
    const elegido = cfg.modo === 'sujeto' && cfg.sujeto === tr.id;
    d.className = 'suj' + (elegido ? ' on' : '');
    d.title = 'Seguir a ' + nombreSujeto(tr.id) + ' toda la toma';
    const pres = Math.round(100 * tr.n / Math.max(1, kb - ka));
    d.innerHTML = `<img loading="lazy" alt="" src="/api/proyectos/${S.p.id}/miniatura/${tr.id}">` +
      `${tr.tabla > 0.2 ? '<span class="badge">' + (tr.clase === 0 ? 'tabla' : '') + '</span>' : ''}` +
      `<button class="desde" title="Seguir desde el momento actual">desde acá</button>` +
      `<div>${CLASE[tr.clase] || 'objeto'} ${idCorto(tr.id)} · ${pres}%</div>`;
    d.onmouseenter = () => { S.hover = tr.id; };
    d.onmouseleave = () => { S.hover = null; };
    d.onclick = (e) => {
      if (e.target.classList.contains('desde')) { seguirDesdeAca(tr.id); return; }
      if (elegido) setCfgToma(si, { modo: 'auto', sujeto: null });
      else setCfgToma(si, { modo: 'sujeto', sujeto: tr.id });
    };
    grid.appendChild(d);
  }
  for (const [id, key, out, fmt] of DESL_TOMA) {
    $(id).value = cfg[key];
    $(out).textContent = fmt(Number(cfg[key]));
  }
  // claves de la toma
  const lc = $('#listaClaves');
  lc.innerHTML = '';
  const claves = [];
  (S.ed.cambios || []).forEach((k, i) => {
    if (!(k.t >= t0 - 1e-6 && k.t < t1)) return;
    // un sujeto que el análisis actual no tiene (se rehízo el análisis y no se lo pudo reencontrar): no cuenta
    const txt = k.sujeto == null ? 'Volver a automático' : (S.pistas && !S.pistas[k.sujeto] ? 'Sujeto que ya no está en el análisis (no cuenta)' : 'Seguir a ' + nombreSujeto(k.sujeto));
    claves.push({ t: k.t, txt, tipo: 'cambios', i });
  });
  (S.ed.anclas || []).forEach((k, i) => { if (k.t >= t0 - 1e-6 && k.t < t1) claves.push({ t: k.t, txt: 'Recuadro corregido a mano', tipo: 'anclas', i }); });
  claves.sort((a, b) => a.t - b.t);
  if (!claves.length) lc.innerHTML = '<p class="vacio">Ninguno. Tocá a alguien en el video para seguirlo desde ese momento, o arrastrá el recuadro.</p>';
  for (const k of claves) {
    const d = document.createElement('div');
    d.className = 'clave';
    d.innerHTML = `<span class="ir"><b>${fmt(k.t)}</b> · ${esc(k.txt)}</span><button title="Quitar">✕</button>`;
    d.querySelector('.ir').onclick = () => irATiempo(k.t);
    d.querySelector('button').onclick = () => { S.ed[k.tipo].splice(k.i, 1); guardar(); };
    lc.appendChild(d);
  }
}
function marcarSeg(sel, v) { for (const b of document.querySelectorAll(sel + ' button')) b.classList.toggle('on', b.dataset.v === v); }

for (const b of document.querySelectorAll('#segModo button')) {
  b.onclick = () => {
    const si = tomaDe(cuadroActual());
    const v = b.dataset.v;
    const cambios = { modo: v };
    if (v === 'sujeto') {
      const cfg = cfgToma(si);
      const r = recuadro(video.currentTime * S.fps);
      const g = cfg.sujeto || (S.tray.sel[r.k] > 0 ? S.tray.sel[r.k] : (S.porToma[si][0] || {}).id);
      if (!g) { toast('No hay sujetos reconocidos en esta toma', true); return; }
      cambios.sujeto = g;
    }
    if (v === 'fijo') cambios.fijo = fijoActual();
    setCfgToma(si, cambios);
  };
}
function fijoActual() {
  const r = recuadro(video.currentTime * S.fps);
  const asp = S.tray.asp;
  const bw = (S.W / S.H >= asp) ? S.H * asp : S.W;
  return { cx: +(r.cx / S.W).toFixed(4), cy: +(r.cy / S.H).toFixed(4), zoom: +Math.max(1, bw / r.cw).toFixed(3) };
}
$('#btnFijoActual').onclick = () => setCfgToma(tomaDe(cuadroActual()), { modo: 'fijo', fijo: fijoActual() });
for (const [id, key, out, fmt] of DESL_TOMA) {
  $(id).oninput = () => {
    $(out).textContent = fmt(Number($(id).value));
    const si = tomaDe(cuadroActual());
    S.ed.tomas = S.ed.tomas || {};
    S.ed.tomas[si] = Object.assign({}, S.ed.tomas[si] || {}, { [key]: Number($(id).value) });
    clearTimeout(S.guardando);
    S.guardando = setTimeout(async () => {
      try { S.tray = await api('/api/proyectos/' + S.p.id + '/edicion', { method: 'PUT', body: S.ed }); } catch (e) { toast(e.message, true); }
    }, 250);
  };
}
$('#btnResetToma').onclick = () => {
  const si = tomaDe(cuadroActual());
  const t0 = S.cortes[si] / S.fps, t1 = S.cortes[si + 1] / S.fps;
  if (S.ed.tomas) delete S.ed.tomas[si];
  S.ed.cambios = (S.ed.cambios || []).filter((k) => !(k.t >= t0 - 1e-6 && k.t < t1));
  S.ed.anclas = (S.ed.anclas || []).filter((k) => !(k.t >= t0 - 1e-6 && k.t < t1));
  guardar();
  toast('Toma ' + (si + 1) + ' en automático');
};

function seguirDesdeAca(gid) {
  const f = cuadroActual();
  const si = tomaDe(f);
  const t = f / S.fps;
  const t0 = S.cortes[si] / S.fps;
  const p = S.pistas[gid];
  if (p && p.toma !== si) { toast('Ese sujeto es de otra toma', true); return; }
  if (t - t0 < 0.2) {
    setCfgToma(si, { modo: 'sujeto', sujeto: gid });
  } else {
    S.ed.cambios = (S.ed.cambios || []).filter((k) => Math.abs(k.t - t) > 0.08);
    S.ed.cambios.push({ t: +t.toFixed(3), sujeto: gid });
    guardar();
  }
  toast('Siguiendo a ' + nombreSujeto(gid) + ' desde ' + fmt(t));
}

// ------------------------------------------------------------------ mouse sobre el video
function aFuente(e) {
  const rc = ov.getBoundingClientRect();
  return { x: (e.clientX - rc.left) / rc.width * S.W, y: (e.clientY - rc.top) / rc.height * S.H };
}
function sujetoEn(pt) {
  const r = recuadro(video.currentTime * S.fps);
  let best = null, area = Infinity;
  for (const d of S.muestras[r.k] || []) {
    const [gid, cls, , x1, y1, x2, y2] = d;
    if (TABLAS.has(cls)) continue;
    if (pt.x >= x1 && pt.x <= x2 && pt.y >= y1 && pt.y <= y2) {
      const a = (x2 - x1) * (y2 - y1);
      if (a < area) { area = a; best = gid; }
    }
  }
  return best;
}
ov.addEventListener('pointerdown', (e) => {
  if (!S.tray) return;
  ov.setPointerCapture(e.pointerId);
  const pt = aFuente(e);
  const r = recuadro(video.currentTime * S.fps);
  const dentro = Math.abs(pt.x - r.cx) <= r.cw / 2 && Math.abs(pt.y - r.cy) <= r.ch / 2;
  S.drag = { x0: pt.x, y0: pt.y, cx0: r.cx, cy0: r.cy, cx: r.cx, cy: r.cy, dentro, activo: false };
});
ov.addEventListener('pointermove', (e) => {
  if (!S.tray) return;
  const pt = aFuente(e);
  if (S.drag) {
    const dx = pt.x - S.drag.x0, dy = pt.y - S.drag.y0;
    if (!S.drag.activo && S.drag.dentro && Math.hypot(dx, dy) > S.W * 0.006) { S.drag.activo = true; video.pause(); }
    if (S.drag.activo) { S.drag.cx = S.drag.cx0 + dx; S.drag.cy = S.drag.cy0 + dy; }
  } else {
    S.hover = sujetoEn(pt);
    ov.style.cursor = S.hover ? 'pointer' : 'crosshair';
  }
});
ov.addEventListener('pointerup', (e) => {
  if (!S.drag) return;
  const d = S.drag;
  S.drag = null;
  if (d.activo) {
    const r = recuadroVisible();
    const cx = clamp(d.cx, r.cw / 2, S.W - r.cw / 2), cy = clamp(d.cy, r.ch / 2, S.H - r.ch / 2);
    const t = video.currentTime;
    S.ed.anclas = (S.ed.anclas || []).filter((k) => Math.abs(k.t - t) > 0.15);
    S.ed.anclas.push({ t: +t.toFixed(3), cx: +(cx / S.W).toFixed(4), cy: +(cy / S.H).toFixed(4) });
    guardar();
    toast('Recuadro corregido en ' + fmt(t));
  } else {
    const g = sujetoEn(aFuente(e));
    if (g) seguirDesdeAca(g);
  }
});
ov.addEventListener('pointerleave', () => { if (!S.drag) S.hover = null; });

// ------------------------------------------------------------------ transporte y teclado
// nivel de cuidado de la temperatura: se recuerda entre sesiones
try {  // "normal" y "fuerte" eran de la 1.8.0/1.8.1: pasan a "seguro"
  const r = localStorage.getItem('regular');
  if (r === 'rapido' || r === 'apagado') $('#selRegular').value = r;
  else if (r) localStorage.setItem('regular', 'seguro');
} catch (e) { /* nada */ }
$('#selRegular').addEventListener('change', (e) => { try { localStorage.setItem('regular', e.target.value); } catch (er) { /* nada */ } });
// cerrar Retimorph (⏻): apaga todo, también las copias que hayan quedado abiertas
$('#btnApagar').onclick = async () => {
  const corriendo = (S.trabajos || []).some((j) => j.estado === 'corriendo' || j.estado === 'en cola');
  if (!confirm(corriendo ? 'Hay un trabajo en curso: si cerrás se corta (lo ya renderizado queda y después podés retomarlo). ¿Cerrar Retimorph?'
    : '¿Cerrar Retimorph? Se apagan todos sus procesos.')) return;
  S.cerrando = true;
  try { await api('/api/apagar', { method: 'POST' }); } catch (e) { /* ya se estaba cerrando */ }
  clearTimeout(pollT);
  $('#apagadoVelo').hidden = false;
  setTimeout(() => { try { window.close(); } catch (e) { /* nada */ } }, 1200);
};
// cerrar la ventana con un render en curso lo corta: se pregunta antes
window.addEventListener('beforeunload', (e) => {
  if (S.cerrando) return;
  if ((S.trabajos || []).some((j) => j.estado === 'corriendo' || j.estado === 'en cola')) { e.preventDefault(); e.returnValue = ''; }
});
function playPausa() { if (reproduciendo()) detener(); else reproducir(1); }
video.addEventListener('play', () => botonesPlay());
video.addEventListener('pause', () => botonesPlay());
$('#btnPlay').onclick = () => { if (!video.paused || (RP.activo && RP.dir > 0)) detener(); else reproducir(1); };
$('#btnReversa').onclick = () => { if (RP.activo && RP.dir < 0) detener(); else reproducir(-1); };
$('#btnAtras').onclick = () => { detener(); pasoProg(-1); };
$('#btnAdelante').onclick = () => { detener(); pasoProg(1); };
$('#btnInicio').onclick = () => { video.pause(); saltoCorte(-1); };
$('#btnFin').onclick = () => { video.pause(); saltoCorte(1); };
$('#chkTodos').onchange = () => actualizarPanelToma(true);
$('#chkSonido').onchange = (e) => { video.muted = !e.target.checked; };

document.addEventListener('keydown', (e) => {
  if ($('#vistaEditor').hidden) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
  if (tag === 'select' || tag === 'textarea') return;
  const k = e.key;
  if (k === 'Escape' && VIS.amp && !(typeof MJ !== 'undefined' && (MJ.sel || MJ.selF))) { e.preventDefault(); ampliar(VIS.amp); return; }
  if (window.teclaMontaje && teclaMontaje(e)) return;
  if ((k === '1' || k === '2') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); ampliar(k === '1' ? 'orig' : 'vert'); return; }
  if ((k === 'c' || k === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey && !$('#btnSinCorr').hidden) { e.preventDefault(); sinCorregir(!SC.on); return; }
  if (k === ' ') { e.preventDefault(); playPausa(); }
  else if (k === 'ArrowLeft') { e.preventDefault(); video.pause(); pasoProg(-(e.shiftKey ? 10 : 1)); }
  else if (k === 'ArrowRight') { e.preventDefault(); video.pause(); pasoProg(e.shiftKey ? 10 : 1); }
  else if (k === 'Home') { e.preventDefault(); $('#btnInicio').click(); }
  else if (k === 'End') { e.preventDefault(); $('#btnFin').click(); }
});

// ------------------------------------------------------------------ formato y render
for (const b of document.querySelectorAll('#segAspecto button')) {
  b.onclick = () => { S.ed.aspecto = b.dataset.v; marcarSeg('#segAspecto', b.dataset.v); ajustarVertical(); mostrarOjo(); guardar(); };
}
$('#selRes').onchange = () => { $('#lblUpscale').hidden = $('#selRes').value !== '4k'; };
function opcionesEncoder() {
  const f = $('#selFormato').value || 'h264';
  const enc = (S.sistema && S.sistema.encoders) || [];
  const nombres = { hevc_nvenc: 'NVENC H.265 (GPU)', h264_nvenc: 'NVENC H.264 (GPU)', hevc_videotoolbox: 'VideoToolbox H.265 (chip de la Mac)',
    h264_videotoolbox: 'VideoToolbox H.264 (chip de la Mac)', libx264: 'x264 (CPU, máxima compatibilidad)', libx265: 'x265 (CPU)' };
  let lista = [];
  if (f === 'h264') lista = enc.filter((e) => nombres[e]);
  if (f === 'h265_10') lista = [enc.includes('hevc_nvenc_10') ? 'hevc_nvenc' : null, enc.includes('hevc_videotoolbox_10') ? 'hevc_videotoolbox' : null,
    enc.includes('libx265_10') ? 'libx265' : null].filter(Boolean);
  $('#selEnc').innerHTML = '<option value="auto">Automático</option>' + lista.map((e) => `<option value="${e}">${nombres[e] || e}</option>`).join('');
  const prores = f.startsWith('prores');
  $('#lblEnc').hidden = prores;
  $('#lblCal').hidden = prores;
}
$('#selFormato').onchange = opcionesEncoder;
$('#btnRender').onclick = async () => {
  const op = {
    aspecto: S.ed.aspecto, res: $('#selRes').value, upscale: $('#selUpscale').value, arreglar: $('#chkArreglar').checked,
    fps_salida: $('#selFps').value ? Number($('#selFps').value) : null, lenta: Number($('#selLenta').value),
    encoder: $('#selEnc').value, calidad: $('#selCal').value, audio: $('#chkAudio').checked,
    formato: $('#selFormato').value || 'h264', color: $('#chkColor').checked, regular: $('#selRegular').value,
  };
  try {
    clearTimeout(S.guardando);
    S.tray = await api('/api/proyectos/' + S.p.id + '/edicion', { method: 'PUT', body: S.ed });
    await api('/api/proyectos/' + S.p.id + '/render', { method: 'POST', body: op });
    toast('Render en cola');
    pollTrabajos();
  } catch (e) { toast(e.message, true); }
};

// ------------------------------------------------------------------ trabajos y salidas
let pollT = null;
async function pollTrabajos() {
  clearTimeout(pollT);
  let activos = false;
  try {
    const antes = Object.fromEntries(S.trabajos.map((j) => [j.id, j.estado]));
    S.trabajos = await api('/api/trabajos');
    activos = S.trabajos.some((j) => j.estado === 'corriendo' || j.estado === 'en cola');
    // lo que pasa de verdad con los renders (también los de otra copia de Retimorph y los que quedaron a medias)
    S.renders = await api('/api/renders').catch(() => S.renders || null);
    if (S.renders && S.renders.externos.length) activos = true;
    marcarPestanaExportar();
    for (const j of S.trabajos) {
      if (antes[j.id] && antes[j.id] !== j.estado && j.estado === 'listo') {
        const enSec = !$('#vistaSecuencia').hidden;
        if (j.tipo === 'analizar' && enSec && SQ.s) {
          toast('Análisis listo'); await cargarProyectos();
          SQ.s = Object.assign(await api('/api/secuencias/' + SQ.s.id), { nombre: SQ.s.nombre }); pintarSecuencia();
        } else if (j.tipo === 'analizar' && S.p && j.proyecto === S.p.id && $('#vistaInicio').hidden) { toast('Análisis listo'); await cargarProyectos(); await abrir(S.p.id); }
        else if (j.tipo === 'analizar' && !$('#vistaInicio').hidden) cargarProyectos();
        if (j.tipo === 'sincronizar' && S.p && j.proyecto === S.p.id) {
          toast('Giroscopio sincronizado (' + j.resultado.calidad + ')');
          if (!$('#vistaCorreccion').hidden && window.cargarCorreccion) cargarCorreccion(true);
        }
        if (j.tipo === 'render' || j.tipo === 'secuencia') { toast('Render listo: ' + j.resultado.nombre); cargarSalidas(); }
      }
      if (j.tipo === 'render' && S.p && j.proyecto === S.p.id && antes[j.id] && antes[j.id] !== j.estado &&
          ['listo', 'cancelado', 'error'].includes(j.estado)) await actualizarPendiente();
      if (antes[j.id] && antes[j.id] !== j.estado && j.estado === 'error') toast(j.texto, true);
    }
    renderTrabajos();
  } catch (e) { /* servidor apagado */ }
  pollT = setTimeout(pollTrabajos, activos ? 800 : 4000);
}
async function actualizarPendiente() {
  if (!S.p) return;
  try {
    const p = await api('/api/proyectos/' + S.p.id);
    S.p.render_pendiente = p.render_pendiente || null;
  } catch (e) { /* nada */ }
  renderTrabajos();
}
function tarjetasReales() {
  // renders que esta ventana no lanzó pero existen: los de otra copia de Retimorph y los que quedaron a medias
  const out = [];
  const R = S.renders;
  if (!R) return out;
  if (R.copias > 1) {
    const d = document.createElement('div');
    d.className = 'trab copias';
    d.innerHTML = `<div class="fila"><b>Hay ${R.copias} copias de Retimorph abiertas</b></div>` +
      '<div class="sub">Si hacen el mismo render a la vez la placa trabaja el doble y el video sale roto.</div>' +
      '<div class="fila"><span></span><button class="chico" data-cerrar-otras="1">Cerrar las otras copias</button></div>';
    out.push(d);
  }
  for (const x of R.externos) {
    const d = document.createElement('div');
    d.className = 'trab otra';
    d.innerHTML = `<div class="fila"><b>${x.secuencia ? 'Secuencia' : 'Render'} · ${esc(x.nombre)}</b><span class="sub">en otra ventana de Retimorph</span>` +
      `<span class="acciones"><button class="chico" data-detener="${esc(x.proyecto)}">Detener</button></span></div>` +
      `<div class="prog-barra"><i style="width:${(100 * (x.progreso || 0)).toFixed(1)}%"></i></div><div class="sub">${esc(x.texto || '')}</div>`;
    out.push(d);
  }
  for (const x of R.cortados) {
    const op = x.op || {};
    const pct = Math.round(100 * x.avance.fraccion);
    const d = document.createElement('div');
    d.className = 'trab pendiente';
    const aviso = x.edicion_cambiada ? 'Cambiaste la edición después: si retomás, empieza de cero con la edición nueva.' :
      'Se cortó antes de terminar. Retomar sigue desde donde quedó.';
    d.innerHTML = `<div class="fila"><b>Render a medias · ${esc(x.nombre)} ${esc(op.aspecto || '')} ${op.res === '4k' ? '4K' : '1080'}</b><span class="sub">${pct} % hecho</span></div>` +
      `<div class="prog-barra"><i style="width:${pct}%"></i></div><div class="sub">${aviso}</div>` +
      `<div class="fila"><button class="chico" data-retomar="${esc(x.proyecto)}">Retomar</button><button class="chico" data-descartar="${esc(x.proyecto)}">Descartar</button></div>`;
    out.push(d);
  }
  return out;
}
// con el mouse encima de la lista no se redibuja (si no, un botón puede cambiar justo cuando lo tocás), salvo que
// aparezca o termine un trabajo
let listaClave = '';
function renderTrabajos() {
  const box = $('#listaTrabajos');
  const js = S.trabajos.filter((j) => j.tipo === 'render' || j.tipo === 'secuencia' || j.estado !== 'listo').slice(0, 8);
  const R = S.renders || { externos: [], cortados: [], copias: 1 };
  const clave = js.map((j) => j.id + j.estado + (j.pausado ? 'p' : '')).join() + '|' + R.externos.map((x) => x.proyecto).join() +
    '|' + R.cortados.map((x) => x.proyecto).join() + '|' + R.copias;
  progresoCorreccion();
  if (box.matches(':hover') && clave === listaClave) return;
  listaClave = clave;
  const reales = tarjetasReales();
  box.innerHTML = js.length || reales.length ? '' : '<p class="vacio">Nada en curso.</p>';
  for (const d of reales) box.appendChild(d);
  for (const j of js) {
    const d = document.createElement('div');
    d.className = 'trab' + (j.estado === 'error' ? ' error' : '');
    const activo = j.estado === 'corriendo' || j.estado === 'en cola';
    const tit = j.tipo === 'analizar' ? 'Análisis' : j.tipo === 'sincronizar' ? 'Sincronizar giroscopio' :
      (j.tipo === 'secuencia' ? 'Secuencia ' : 'Render ') + ((j.datos.aspecto || '') + ' ' + (j.datos.res === '4k' ? '4K' : '1080'));
    let extra = '';
    if (j.estado === 'listo' && j.resultado && j.resultado.nombre) {
      const r = j.resultado;
      extra = (j.tipo === 'secuencia' ? `<div class="sub">${r.tam[0]}x${r.tam[1]} · ${r.fps.toFixed(2)} fps · ${esc(r.formato || '')} · ${r.clips} clips · ${r.duracion} s</div>` :
        `<div class="sub">${r.tam[0]}x${r.tam[1]} · ${r.fps.toFixed(2)} fps · ${esc(r.formato || '')} · ${r.intermedios} cuadros con optical flow · ${r.encoder} · ${Math.round(r.segundos)} s</div>`) +
        (r.regulador && r.regulador.espera_pct >= 2 ? `<div class="sub">Frenó por temperatura el ${Math.round(r.regulador.espera_pct)} % del tiempo${r.regulador.temp_max ? ' (máximo ' + r.regulador.temp_max + ' °C)' : ''}</div>` : '') +
        `<div class="fila"><a href="/salidas/${encodeURIComponent(r.nombre)}" target="_blank">Ver / descargar</a><button class="chico" data-mostrar="${esc(r.nombre)}">Mostrar en carpeta</button></div>`;
    }
    const corre = j.estado === 'corriendo';
    const botones = (corre ? `<button class="chico" data-pausa="${j.id}" data-v="${j.pausado ? 0 : 1}" title="${j.pausado ? 'Sigue desde donde quedó' : 'Frena el trabajo para que la PC descanse y se enfríe; no se pierde nada'}">${j.pausado ? '▶ Seguir' : '⏸ Pausar'}</button>` : '') +
      (activo ? '<button class="chico" data-cancel="' + j.id + '">Cancelar</button>' : '');
    d.innerHTML = `<div class="fila"><b>${tit}</b><span class="sub">${j.pausado && corre ? 'en pausa' : j.estado}</span><span class="acciones">${botones}</span></div>` +
      (activo ? `<div class="prog-barra"><i style="width:${(100 * j.progreso).toFixed(1)}%"></i></div>` : '') +
      `<div class="sub">${esc(j.texto || '')}</div>` + extra;
    box.appendChild(d);
  }
}
function progresoCorreccion() {
  // progreso del análisis / sincronización en la vista de corrección
  if (S.p && !$('#vistaCorreccion').hidden) {
    const ja = S.trabajos.find((j) => (j.tipo === 'analizar' || j.tipo === 'sincronizar') && j.proyecto === S.p.id && (j.estado === 'corriendo' || j.estado === 'en cola'));
    $('#anaProg').hidden = !ja;
    $('#btnAnalizar').disabled = !!ja;
    $('#btnSincronizar').disabled = !!ja;
    if (ja) {
      $('#anaProg i').style.width = (100 * ja.progreso).toFixed(1) + '%';
      $('#anaProg span').textContent = ja.texto;
      $('#btnCancelarAna').onclick = () => api('/api/trabajos/' + ja.id + '/cancelar', { method: 'POST' }).then(pollTrabajos);
    }
  }
}
$('#listaTrabajos').addEventListener('click', (e) => {
  const c = e.target.dataset.cancel, m = e.target.dataset.mostrar, pz = e.target.dataset.pausa;
  if (c) api('/api/trabajos/' + c + '/cancelar', { method: 'POST' }).then(pollTrabajos);
  if (pz) api('/api/trabajos/' + pz + '/pausa', { method: 'POST', body: { pausado: e.target.dataset.v === '1' } }).then(pollTrabajos)
    .catch((er) => toast(er.message, true));
  const ret = e.target.dataset.retomar, desc = e.target.dataset.descartar, det = e.target.dataset.detener;
  const corte = (pid) => S.renders && S.renders.cortados.find((x) => x.proyecto === pid);
  if (ret && corte(ret)) {
    // mismas opciones y misma edición guardada: sigue desde la última parte terminada
    api('/api/proyectos/' + ret + '/render', { method: 'POST', body: corte(ret).op })
      .then(() => { toast('Retomando el render'); if (S.p && S.p.id === ret) S.p.render_pendiente = null; S.renders = null; pollTrabajos(); })
      .catch((er) => toast(er.message, true));
  }
  if (desc && confirm('¿Descartar lo que ya estaba renderizado? Se borra y el próximo render empieza de cero.')) {
    api('/api/proyectos/' + desc + '/render_pendiente', { method: 'DELETE' })
      .then(() => { if (S.p && S.p.id === desc) S.p.render_pendiente = null; S.renders = null; pollTrabajos(); })
      .catch((er) => toast(er.message, true));
  }
  if (det && confirm('¿Detener ese render? Lo ya hecho queda guardado y después podés retomarlo.')) {
    api('/api/renders/detener', { method: 'POST', body: { proyecto: det } })
      .then(() => { toast('Pedido de detener enviado'); setTimeout(pollTrabajos, 1500); })
      .catch((er) => toast(er.message, true));
  }
  if (e.target.dataset.cerrarOtras) {
    api('/api/copias/cerrar_otras', { method: 'POST' })
      .then((r) => { toast(r.cerradas === 1 ? 'Se cerró 1 copia' : 'Se cerraron ' + r.cerradas + ' copias'); pollTrabajos(); })
      .catch((er) => toast(er.message, true));
  }
  if (m) api('/api/salidas/' + encodeURIComponent(m) + '/mostrar', { method: 'POST' }).catch((er) => toast(er.message, true));
});
async function cargarSalidas() {
  const l = await api('/api/salidas').catch(() => []);
  const box = $('#listaSalidas');
  if (!l.length) { box.innerHTML = '<p class="vacio">Todavía no exportaste nada.</p>'; return; }
  box.innerHTML = l.slice(0, 12).map((s) => `<div class="trab"><div class="fila"><a href="/salidas/${encodeURIComponent(s.nombre)}" target="_blank">${esc(s.nombre)}</a><span class="sub">${s.mb} MB</span></div>` +
    `<div class="fila"><span></span><button class="chico" data-mostrar="${esc(s.nombre)}">Mostrar en carpeta</button></div></div>`).join('');
}
$('#listaSalidas').addEventListener('click', (e) => {
  const m = e.target.dataset.mostrar;
  if (m) api('/api/salidas/' + encodeURIComponent(m) + '/mostrar', { method: 'POST' }).catch((er) => toast(er.message, true));
});

// ------------------------------------------------------------------ abrir videos
$('#btnBorrar').onclick = async () => {
  if (!S.p || !confirm('¿Borrar el proyecto "' + S.p.nombre + '"? Se borra el análisis y la edición; tu video original y los exportados no se tocan.')) return;
  try {
    video.pause(); video.removeAttribute('src'); video.load();
    await api('/api/proyectos/' + S.p.id, { method: 'DELETE' });
    S.p = null; S.ana = null; S.tray = null; S.muestras = null; location.hash = '';
    await cargarProyectos(); mostrar('vistaInicio'); $('#btnBorrar').hidden = true; $('#btnCorreccion').hidden = true;
  } catch (e) { toast(e.message, true); }
};
$('#btnNuevo').onclick = () => { video.pause(); if (typeof detener === 'function') detener(); abrirBiblioteca(); };
$('#btnCorreccion').onclick = () => { if (S.p) { video.pause(); mostrarCorreccion(); } };
$('#btnReanalizar').onclick = () => { if (S.p) { video.pause(); mostrarCorreccion(); } };
$('#selProyecto').onchange = (e) => { if (e.target.value) { video.pause(); abrir(e.target.value).catch((er) => toast(er.message, true)); } };
window.addEventListener('resize', () => { ajustarVertical(); dibujarTimeline(); });
window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (id.startsWith('sec:')) { if (!SQ.s || SQ.s.id !== id.slice(4) || $('#vistaSecuencia').hidden) abrirSecuencia(id.slice(4)).catch((e) => toast(e.message, true)); }
  else if (id && (!S.p || S.p.id !== id || (!$('#vistaSecuencia').hidden && S.abriendo !== id))) abrir(id).catch((e) => toast(e.message, true));
});

window.addEventListener('DOMContentLoaded', init);
