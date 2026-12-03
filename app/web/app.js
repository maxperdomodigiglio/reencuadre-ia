'use strict';
/* Reencuadre IA — editor */
const $ = (s) => document.querySelector(s);
const CLASE = { 0: 'persona', 1: 'bici', 2: 'auto', 3: 'moto', 5: 'colectivo', 7: 'camión', 8: 'bote', 16: 'perro', 17: 'caballo',
  30: 'esquís', 31: 'snowboard', 32: 'pelota', 36: 'skate', 37: 'surf' };
const TABLAS = new Set([36, 37, 31, 30]);
const ASP = { '9:16': 9 / 16, '4:5': 4 / 5, '1:1': 1, '16:9': 16 / 9 };
const DEF = { modo: 'auto', sujeto: null, zoom_max: 1.3, tam: 0.38, altura: 0.55, suavidad: 1.0 };

const S = {
  sistema: null, p: null, ana: null, muestras: null, tray: null, ed: null,
  fps: 30, W: 1920, H: 1080, paso: 1, cortes: [0, 1], pistas: {}, porToma: [],
  inP: null, outP: null, hover: null, mouse: null, drag: null, tomaVista: -1, trabajos: [], guardando: null,
};

const video = $('#video');
const ov = $('#overlay');
const vert = $('#vertical');
const tl = $('#timeline');
const glO = new VistaGL($('#glOrig'));
const glV = new VistaGL(vert);
if (glO.ok) $('#cajaOrig').classList.add('gl');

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
  for (const id of ['vistaInicio', 'vistaCorreccion', 'vistaEditor']) $('#' + id).hidden = (id !== v);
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
function cfgToma(si) { return Object.assign({}, DEF, (S.ed.tomas || {})[si] || {}); }
function setCfgToma(si, cambios) {
  S.ed.tomas = S.ed.tomas || {};
  S.ed.tomas[si] = Object.assign({}, (S.ed.tomas[si] || {}), cambios);
  guardar();
}
function enRecorte(t) { return (S.ed.recortes || []).find((r) => t >= r[0] && t < r[1]); }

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
  dibujarRecortes();
  dibujarTimeline();
}

// ------------------------------------------------------------------ inicio
async function init() {
  try {
    S.sistema = await api('/api/sistema');
    const g = S.sistema.gpu;
    const chip = $('#chipGpu');
    chip.textContent = g.cuda ? ('GPU: ' + g.nombre) : 'Sin GPU (CPU, lento)';
    chip.className = 'chip ' + (g.cuda ? 'ok' : 'mal');
    const enc = S.sistema.encoders;
    const forms = S.sistema.formatos.filter(([k]) => k === 'h264' || (k === 'h265_10' && (enc.includes('hevc_nvenc_10') || enc.includes('libx265_10'))) ||
      (k.startsWith('prores') && enc.includes('prores_ks')));
    $('#selFormato').innerHTML = forms.map(([k, n]) => `<option value="${k}">${n}${k === 'h264' ? ' (.mp4, el más compatible)' : k === 'h265_10' ? ' (.mp4)' : ' (.mov, para editar)'}</option>`).join('');
    opcionesEncoder();
    if (window.initColorSistema) initColorSistema(S.sistema);
  } catch (e) { toast('No hay conexión con el servidor: ' + e.message, true); }
  await cargarProyectos();
  await cargarEntrada();
  const id = location.hash.slice(1);
  if (id) await abrir(id).catch(() => mostrar('vistaInicio'));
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

async function cargarEntrada() {
  const l = await api('/api/entrada').catch(() => []);
  const box = $('#listaEntrada');
  if (!l.length) { box.innerHTML = '<p class="vacio">No hay videos en la carpeta de entrada.</p>'; return; }
  box.innerHTML = '';
  for (const v of l) {
    const b = document.createElement('button');
    b.innerHTML = `<span>${esc(v.nombre)}</span><span class="sub">${v.mb} MB</span>`;
    b.onclick = () => crearDesdeRuta(v.ruta);
    box.appendChild(b);
  }
}

async function crearDesdeRuta(ruta) {
  try {
    const p = await api('/api/proyectos/ruta', { method: 'POST', body: { ruta } });
    await cargarProyectos();
    await abrir(p.id);
  } catch (e) { toast(e.message, true); }
}

function subir(file) {
  const fd = new FormData();
  fd.append('archivo', file);
  const xhr = new XMLHttpRequest();
  const prog = $('#progSubida');
  prog.hidden = false;
  xhr.upload.onprogress = (e) => { if (e.lengthComputable) prog.value = e.loaded / e.total; };
  xhr.onload = async () => {
    prog.hidden = true;
    if (xhr.status !== 200) { let m = xhr.statusText; try { m = JSON.parse(xhr.responseText).detail; } catch (e) { /* */ } toast(m, true); return; }
    const p = JSON.parse(xhr.responseText);
    await cargarProyectos();
    abrir(p.id);
  };
  xhr.onerror = () => { prog.hidden = true; toast('Falló la subida', true); };
  xhr.open('POST', '/api/proyectos/subir');
  xhr.send(fd);
}

// ------------------------------------------------------------------ abrir proyecto
async function abrir(id, forzarCorreccion) {
  const p = await api('/api/proyectos/' + id);
  S.p = p;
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
  $('#cajaOrig').style.aspectRatio = S.W + ' / ' + S.H;
  video.src = '/api/proyectos/' + id + '/proxy.mp4';
  S.tomaVista = -1;
  S.inP = S.outP = null;
  marcarSeg('#segAspecto', S.ed.aspecto);
  $('#lblRep').textContent = S.ana.repetidos ? '(' + S.ana.repetidos + ' cuadros repetidos)' : '(no se detectaron)';
  mostrar('vistaEditor');
  ajustarVertical();
  dibujarRecortes();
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
function ajustarVertical() {
  const asp = ASP[S.ed ? S.ed.aspecto : '9:16'] || 9 / 16;
  const hmax = Math.min(window.innerHeight * 0.72, 680);
  const w = Math.min(hmax * asp, 440);
  vert.style.width = Math.round(w) + 'px';
  vert.style.height = Math.round(w / asp) + 'px';
}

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
  c.rect((r.cx - r.cw / 2) * s, (r.cy - r.ch / 2) * s, r.cw * s, r.ch * s);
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
      c.strokeStyle = hv ? '#ffd166' : on ? '#3ddc97' : 'rgba(255,255,255,0.55)';
      c.strokeRect(x1 * s, y1 * s, (x2 - x1) * s, (y2 - y1) * s);
      if (on || hv || (x2 - x1) * s > 26) {
        const txt = (CLASE[cls] || '') + ' ' + idCorto(gid);
        const tw = c.measureText(txt).width + 8;
        c.fillStyle = on ? '#3ddc97' : hv ? '#ffd166' : 'rgba(0,0,0,0.6)';
        c.fillRect(x1 * s, y1 * s - 16 * (window.devicePixelRatio || 1), tw, 16 * (window.devicePixelRatio || 1));
        c.fillStyle = on || hv ? '#06110c' : '#fff';
        c.fillText(txt, x1 * s + 4, y1 * s - 4 * (window.devicePixelRatio || 1));
      }
    }
  }
  c.lineWidth = 2 * (window.devicePixelRatio || 1);
  c.strokeStyle = '#45c8ff';
  if (S.drag && S.drag.activo) c.setLineDash([8, 6]);
  c.strokeRect((r.cx - r.cw / 2) * s, (r.cy - r.ch / 2) * s, r.cw * s, r.ch * s);
  c.setLineDash([]);
}

let ultimoScope = 0;
function dibujarVertical(r) {
  ajustarCanvas(vert);
  if (!video.videoWidth) return;
  const conColor = !$('#chkSinColor').checked;
  const kx = video.videoWidth / S.W, ky = video.videoHeight / S.H;
  glV.dibujar(video, (r.cx - r.cw / 2) * kx, (r.cy - r.ch / 2) * ky, r.cw * kx, r.ch * ky, conColor);
  if (glO.ok) {
    const go = $('#glOrig');
    ajustarCanvas(go);
    glO.dibujar(video, 0, 0, video.videoWidth, video.videoHeight, conColor);
  }
  $('#marcaRecorte').hidden = !enRecorte(video.currentTime);
  const ahora = performance.now();
  if ($('#chkScope').checked && ahora - ultimoScope > 160) { ultimoScope = ahora; dibujarScope(vert, $('#scope')); }
}
$('#chkScope').onchange = (e) => { $('#scope').hidden = !e.target.checked; };

function dibujarTimeline() {
  if (!S.ana) return;
  ajustarCanvas(tl);
  const c = tl.getContext('2d');
  const w = tl.width, h = tl.height, dpr = window.devicePixelRatio || 1;
  const n = nCuadros();
  const X = (f) => (f / n) * w;
  c.clearRect(0, 0, w, h);
  const cur = cuadroActual();
  const si = tomaDe(cur);
  for (let i = 0; i < S.cortes.length - 1; i++) {
    const a = X(S.cortes[i]), b = X(S.cortes[i + 1]);
    const conf = (S.ed.tomas || {})[i] || {};
    c.fillStyle = i === si ? '#2d4a63' : (i % 2 ? '#222b36' : '#1b232d');
    c.fillRect(a + 1, 14 * dpr, b - a - 2, h - 28 * dpr);
    if (conf.modo && conf.modo !== 'auto') { c.fillStyle = '#3ddc97'; c.fillRect(a + 1, h - 18 * dpr, b - a - 2, 3 * dpr); }
    if (S.ed.color && S.ed.color.tomas && S.ed.color.tomas[i]) { c.fillStyle = '#c792ea'; c.fillRect(a + 1, 14 * dpr, b - a - 2, 3 * dpr); }
    c.fillStyle = '#9aa3b2';
    c.font = 11 * dpr + 'px system-ui';
    if (b - a > 22 * dpr) c.fillText('T' + (i + 1), a + 5 * dpr, 28 * dpr);
  }
  for (const r of S.ed.recortes || []) {
    const a = X(r[0] * S.fps), b = X(r[1] * S.fps);
    c.fillStyle = 'rgba(255,80,90,0.45)';
    c.fillRect(a, 10 * dpr, Math.max(2, b - a), h - 20 * dpr);
  }
  for (const k of S.ed.cambios || []) {
    const x = X(k.t * S.fps);
    c.fillStyle = '#3ddc97';
    c.beginPath(); c.moveTo(x, 12 * dpr); c.lineTo(x - 5 * dpr, 4 * dpr); c.lineTo(x + 5 * dpr, 4 * dpr); c.fill();
  }
  for (const k of S.ed.anclas || []) {
    const x = X(k.t * S.fps);
    c.fillStyle = '#45c8ff';
    c.beginPath(); c.moveTo(x, h - 12 * dpr); c.lineTo(x - 5 * dpr, h - 4 * dpr); c.lineTo(x + 5 * dpr, h - 4 * dpr); c.fill();
  }
  for (const [m, col] of [[S.inP, '#ffd166'], [S.outP, '#ffd166']]) {
    if (m == null) continue;
    c.fillStyle = col;
    c.fillRect(X(m * S.fps) - dpr, 6 * dpr, 2 * dpr, h - 12 * dpr);
  }
  c.fillStyle = '#fff';
  c.fillRect(X(video.currentTime * S.fps) - dpr, 0, 2 * dpr, h);
  if (window.dibujarVelocidad) dibujarVelocidad();
}

let ultimoT = -1;
function loop() {
  if (S.p && S.tray && S.muestras && !$('#vistaEditor').hidden) {
    const t = video.currentTime;
    if (!video.paused) {
      const rc = enRecorte(t);
      if (rc) video.currentTime = Math.min(rc[1] + 0.001, video.duration || rc[1]);
      if (window.velEn) { const pr = clamp(velEn(t), 0.0625, 4); if (Math.abs(video.playbackRate - pr) > 0.01) video.playbackRate = pr; }
    }
    const r = recuadroVisible();
    dibujarOverlay(r);
    dibujarVertical(r);
    if (t !== ultimoT) {
      ultimoT = t;
      $('#lblTiempo').textContent = fmt(t) + '  ·  #' + cuadroActual();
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
  for (const [id, key, out, dec] of [['#rngZoom', 'zoom_max', '#oZoom', 2], ['#rngTam', 'tam', '#oTam', 2], ['#rngAlt', 'altura', '#oAlt', 2], ['#rngSuav', 'suavidad', '#oSuav', 1]]) {
    $(id).value = cfg[key];
    $(out).textContent = Number(cfg[key]).toFixed(dec);
  }
  // claves de la toma
  const lc = $('#listaClaves');
  lc.innerHTML = '';
  const claves = [];
  (S.ed.cambios || []).forEach((k, i) => { if (k.t >= t0 - 1e-6 && k.t < t1) claves.push({ t: k.t, txt: k.sujeto == null ? 'Volver a automático' : 'Seguir a ' + nombreSujeto(k.sujeto), tipo: 'cambios', i }); });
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
for (const [id, key, out, dec] of [['#rngZoom', 'zoom_max', '#oZoom', 2], ['#rngTam', 'tam', '#oTam', 2], ['#rngAlt', 'altura', '#oAlt', 2], ['#rngSuav', 'suavidad', '#oSuav', 1]]) {
  $(id).oninput = () => {
    $(out).textContent = Number($(id).value).toFixed(dec);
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
function playPausa() { if (video.paused) video.play(); else video.pause(); }
video.addEventListener('play', () => { $('#btnPlay').textContent = '⏸'; });
video.addEventListener('pause', () => { $('#btnPlay').textContent = '▶︎'; });
$('#btnPlay').onclick = playPausa;
$('#btnAtras').onclick = () => { video.pause(); irA(cuadroActual() - 1); };
$('#btnAdelante').onclick = () => { video.pause(); irA(cuadroActual() + 1); };
$('#btnInicio').onclick = () => { const si = tomaDe(cuadroActual()); irA(S.cortes[si]); };
$('#btnFin').onclick = () => { const si = tomaDe(cuadroActual()); irA(S.cortes[Math.min(si + 1, S.cortes.length - 2)]); };
$('#chkTodos').onchange = () => actualizarPanelToma(true);
$('#chkSonido').onchange = (e) => { video.muted = !e.target.checked; };

document.addEventListener('keydown', (e) => {
  if ($('#vistaEditor').hidden) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
  if (tag === 'select' || tag === 'textarea') return;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); playPausa(); }
  else if (k === 'ArrowLeft') { e.preventDefault(); video.pause(); irA(cuadroActual() - (e.shiftKey ? 10 : 1)); }
  else if (k === 'ArrowRight') { e.preventDefault(); video.pause(); irA(cuadroActual() + (e.shiftKey ? 10 : 1)); }
  else if (k === 'Home') { e.preventDefault(); $('#btnInicio').click(); }
  else if (k === 'End') { e.preventDefault(); $('#btnFin').click(); }
  else if (k === 'i' || k === 'I') marcar('in');
  else if (k === 'o' || k === 'O') marcar('out');
});

// timeline: click y arrastre para moverse
let tlDrag = false;
function tlSeek(e) { const rc = tl.getBoundingClientRect(); irA(Math.floor(clamp((e.clientX - rc.left) / rc.width, 0, 1) * nCuadros())); }
tl.addEventListener('pointerdown', (e) => { tlDrag = true; tl.setPointerCapture(e.pointerId); video.pause(); tlSeek(e); });
tl.addEventListener('pointermove', (e) => { if (tlDrag) tlSeek(e); });
tl.addEventListener('pointerup', () => { tlDrag = false; });

// ------------------------------------------------------------------ recortes
function marcar(cual) {
  const t = cuadroActual() / S.fps;
  if (cual === 'in') S.inP = t; else S.outP = t;
  $('#lblMarcas').textContent = `Entrada ${fmt(S.inP)} · Salida ${fmt(S.outP)}`;
  dibujarTimeline();
}
$('#btnIn').onclick = () => marcar('in');
$('#btnOut').onclick = () => marcar('out');
function agregarRecorte(a, b) {
  const rs = (S.ed.recortes || []).concat([[a, b]]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of rs) {
    if (out.length && r[0] <= out[out.length - 1][1] + 1e-4) out[out.length - 1][1] = Math.max(out[out.length - 1][1], r[1]);
    else out.push([r[0], r[1]]);
  }
  S.ed.recortes = out.map((r) => [+r[0].toFixed(4), +r[1].toFixed(4)]);
  guardar();
}
$('#btnRecortar').onclick = () => {
  if (S.inP == null || S.outP == null || S.outP <= S.inP) { toast('Marcá entrada (I) y salida (O) primero', true); return; }
  agregarRecorte(S.inP, S.outP);
  toast('Tramo eliminado: ' + fmt(S.inP) + '–' + fmt(S.outP));
  S.inP = S.outP = null;
  $('#lblMarcas').textContent = '';
};
$('#btnRecortarToma').onclick = () => {
  const si = tomaDe(cuadroActual());
  agregarRecorte(S.cortes[si] / S.fps, S.cortes[si + 1] / S.fps);
  toast('Toma ' + (si + 1) + ' eliminada');
};
function dibujarRecortes() {
  const box = $('#listaRecortes');
  box.innerHTML = '';
  (S.ed.recortes || []).forEach((r, i) => {
    const s = document.createElement('span');
    s.innerHTML = `<a href="#" class="ir">✂ ${fmt(r[0])}–${fmt(r[1])}</a><button title="Restaurar este tramo">✕</button>`;
    s.querySelector('.ir').onclick = (e) => { e.preventDefault(); irATiempo(r[0]); };
    s.querySelector('button').onclick = () => { S.ed.recortes.splice(i, 1); guardar(); };
    box.appendChild(s);
  });
}

// ------------------------------------------------------------------ formato y render
for (const b of document.querySelectorAll('#segAspecto button')) {
  b.onclick = () => { S.ed.aspecto = b.dataset.v; marcarSeg('#segAspecto', b.dataset.v); ajustarVertical(); guardar(); };
}
$('#selRes').onchange = () => { $('#lblUpscale').hidden = $('#selRes').value !== '4k'; };
function opcionesEncoder() {
  const f = $('#selFormato').value || 'h264';
  const enc = (S.sistema && S.sistema.encoders) || [];
  const nombres = { hevc_nvenc: 'NVENC H.265 (GPU)', h264_nvenc: 'NVENC H.264 (GPU)', libx264: 'x264 (CPU, máxima compatibilidad)', libx265: 'x265 (CPU)' };
  let lista = [];
  if (f === 'h264') lista = enc.filter((e) => nombres[e]);
  if (f === 'h265_10') lista = [enc.includes('hevc_nvenc_10') ? 'hevc_nvenc' : null, enc.includes('libx265_10') ? 'libx265' : null].filter(Boolean);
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
    formato: $('#selFormato').value || 'h264', color: $('#chkColor').checked,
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
    for (const j of S.trabajos) {
      if (antes[j.id] && antes[j.id] !== j.estado && j.estado === 'listo') {
        if (j.tipo === 'analizar' && S.p && j.proyecto === S.p.id) { toast('Análisis listo'); await cargarProyectos(); await abrir(S.p.id); }
        if (j.tipo === 'sincronizar' && S.p && j.proyecto === S.p.id) {
          toast('Giroscopio sincronizado (' + j.resultado.calidad + ')');
          if (!$('#vistaCorreccion').hidden && window.cargarCorreccion) cargarCorreccion(true);
        }
        if (j.tipo === 'render') { toast('Render listo: ' + j.resultado.nombre); cargarSalidas(); }
      }
      if (antes[j.id] && antes[j.id] !== j.estado && j.estado === 'error') toast(j.texto, true);
    }
    renderTrabajos();
  } catch (e) { /* servidor apagado */ }
  pollT = setTimeout(pollTrabajos, activos ? 800 : 4000);
}
function renderTrabajos() {
  const box = $('#listaTrabajos');
  const js = S.trabajos.filter((j) => j.tipo === 'render' || j.estado !== 'listo').slice(0, 8);
  box.innerHTML = js.length ? '' : '<p class="vacio">Nada en curso.</p>';
  for (const j of js) {
    const d = document.createElement('div');
    d.className = 'trab' + (j.estado === 'error' ? ' error' : '');
    const activo = j.estado === 'corriendo' || j.estado === 'en cola';
    const tit = j.tipo === 'analizar' ? 'Análisis' : j.tipo === 'sincronizar' ? 'Sincronizar giroscopio' :
      'Render ' + ((j.datos.aspecto || '') + ' ' + (j.datos.res === '4k' ? '4K' : '1080'));
    let extra = '';
    if (j.estado === 'listo' && j.resultado && j.resultado.nombre) {
      const r = j.resultado;
      extra = `<div class="sub">${r.tam[0]}x${r.tam[1]} · ${r.fps.toFixed(2)} fps · ${esc(r.formato || '')} · ${r.intermedios} cuadros con optical flow · ${r.encoder} · ${Math.round(r.segundos)} s</div>` +
        `<div class="fila"><a href="/salidas/${encodeURIComponent(r.nombre)}" target="_blank">Ver / descargar</a><button class="chico" data-mostrar="${esc(r.nombre)}">Mostrar en carpeta</button></div>`;
    }
    d.innerHTML = `<div class="fila"><b>${tit}</b><span class="sub">${j.estado}</span>${activo ? '<button class="chico" data-cancel="' + j.id + '">Cancelar</button>' : ''}</div>` +
      (activo ? `<div class="prog-barra"><i style="width:${(100 * j.progreso).toFixed(1)}%"></i></div>` : '') +
      `<div class="sub">${esc(j.texto || '')}</div>` + extra;
    box.appendChild(d);
  }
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
  const c = e.target.dataset.cancel, m = e.target.dataset.mostrar;
  if (c) api('/api/trabajos/' + c + '/cancelar', { method: 'POST' }).then(pollTrabajos);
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
$('#btnNuevo').onclick = () => { video.pause(); mostrar('vistaInicio'); cargarEntrada(); };
$('#btnCorreccion').onclick = () => { if (S.p) { video.pause(); mostrarCorreccion(); } };
$('#btnReanalizar').onclick = () => { if (S.p) { video.pause(); mostrarCorreccion(); } };
$('#selProyecto').onchange = (e) => { if (e.target.value) { video.pause(); abrir(e.target.value).catch((er) => toast(er.message, true)); } };
$('#formRuta').onsubmit = (e) => { e.preventDefault(); const r = $('#inpRuta').value.trim(); if (r) crearDesdeRuta(r); };
const zona = $('#zonaSoltar');
$('#inpArchivo').onchange = (e) => { if (e.target.files[0]) subir(e.target.files[0]); };
zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('encima'); });
zona.addEventListener('dragleave', () => zona.classList.remove('encima'));
zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('encima'); if (e.dataTransfer.files[0]) subir(e.dataTransfer.files[0]); });
window.addEventListener('resize', () => { ajustarVertical(); dibujarTimeline(); });
window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (id && (!S.p || S.p.id !== id)) abrir(id).catch((e) => toast(e.message, true));
});

window.addEventListener('DOMContentLoaded', init);
