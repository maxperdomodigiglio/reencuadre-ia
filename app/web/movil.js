'use strict';
/* Retimorph light: lo justo para usarlo desde el iPhone (por el QR): subir clips, analizarlos, ver el encuadre
   vertical, exportar, seguir los trabajos y ver o guardar los videos. El montaje, el color y los sujetos se hacen en
   la versión completa. */
const $ = (s) => document.querySelector(s);
const M = { sis: null, ps: [], carpetas: [], carpeta: null, trab: [], renders: null, salidas: [], pest: 'pClips',
  clip: null, p: null, tray: null, poll: null, subidas: [], verVideo: null, dibujando: false };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, u) => a + (b - a) * u;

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
function toast(m, error) {
  const t = $('#mToast');
  t.textContent = m;
  t.className = 'm-toast' + (error ? ' error' : '');
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, error ? 5000 : 2600);
}
function dur(t) {
  t = Math.max(0, t || 0);
  const m = Math.floor(t / 60), s = Math.floor(t - m * 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}
function marcar(sel, v) { for (const b of document.querySelectorAll(sel + ' button')) b.classList.toggle('on', b.dataset.v === v); }
function analizando(pid) {
  return M.trab.find((j) => j.proyecto === pid && (j.tipo === 'analizar' || j.tipo === 'sincronizar') && (j.estado === 'corriendo' || j.estado === 'en cola'));
}

// ------------------------------------------------------------------ pestañas
function irA(p) {
  M.pest = p;
  for (const s of document.querySelectorAll('.m-pest')) s.hidden = s.id !== p;
  for (const b of document.querySelectorAll('.m-nav button')) b.classList.toggle('on', b.dataset.pest === p);
  if (p === 'pVideos') cargarVideos();
  if (p === 'pTrab') pintarTrabajos();
  window.scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.m-nav button')) b.onclick = () => irA(b.dataset.pest);

// ------------------------------------------------------------------ clips
async function cargarClips() {
  const [ps, cs] = await Promise.all([api('/api/proyectos').catch(() => []), api('/api/carpetas').catch(() => [])]);
  M.ps = ps;
  M.carpetas = cs;
  if (M.carpeta && !cs.includes(M.carpeta)) M.carpeta = null;
  pintarClips();
}
function pintarClips() {
  const cuenta = (c) => M.ps.filter((p) => (p.carpeta || '') === c).length;
  let h = `<button data-c="*" class="${M.carpeta === null ? 'on' : ''}">Todos<span>${M.ps.length}</span></button>`;
  for (const c of M.carpetas) h += `<button data-c="${esc(c)}" class="${M.carpeta === c ? 'on' : ''}">📁 ${esc(c)}<span>${cuenta(c)}</span></button>`;
  $('#mCarpetas').innerHTML = h;
  $('#mCarpetas').hidden = !M.carpetas.length;
  const vs = M.ps.filter((p) => M.carpeta === null || (p.carpeta || '') === M.carpeta);
  $('#mVacio').hidden = vs.length > 0;
  $('#mGrilla').innerHTML = vs.map((p) => `<button class="m-clip" data-id="${p.id}"><div class="m-mini">` +
    `<img loading="lazy" alt="" src="/api/proyectos/${p.id}/portada.jpg?v=${Math.round(p.creado)}">` +
    `<span class="m-est"></span><span class="m-dur">${dur(p.duracion)}</span><i class="m-prog"></i></div>` +
    `<div class="m-info"><b>${esc(p.nombre)}</b><span>${p.ancho}x${p.alto}${p.giro ? ' · 🧭' : ''}</span></div></button>`).join('');
  pintarEstados();
}
function pintarEstados() {
  for (const d of document.querySelectorAll('.m-clip')) {
    const p = M.ps.find((x) => x.id === d.dataset.id);
    if (!p) continue;
    const j = analizando(p.id);
    const est = j ? (j.estado === 'corriendo' ? 'corre' : 'cola') : p.estado === 'listo' ? 'listo' : 'sin';
    const b = d.querySelector('.m-est');
    b.className = 'm-est ' + est;
    b.textContent = est === 'corre' ? Math.round(100 * j.progreso) + ' %' : { cola: 'En cola', listo: '✓', sin: 'Sin analizar' }[est] || '';
    d.querySelector('.m-prog').style.width = est === 'corre' ? (100 * j.progreso).toFixed(0) + '%' : '0';
  }
}
$('#mCarpetas').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-c]');
  if (!b) return;
  M.carpeta = b.dataset.c === '*' ? null : b.dataset.c;
  pintarClips();
});
$('#mGrilla').addEventListener('click', (e) => {
  const d = e.target.closest('.m-clip');
  if (d) abrirClip(d.dataset.id);
});

// ------------------------------------------------------------------ subir desde el iPhone
try { const v = localStorage.getItem('autoAnalizar'); if (v !== null) $('#mAuto').checked = v === '1'; } catch (e) { /* nada */ }
$('#mAuto').onchange = (e) => { try { localStorage.setItem('autoAnalizar', e.target.checked ? '1' : '0'); } catch (er) { /* nada */ } };
function pintarSubidas() {
  $('#mSubidas').innerHTML = M.subidas.filter((f) => !f.listo || f.error).map((f) => `<div class="m-sub${f.error ? ' error' : ''}">` +
    `<span>${esc(f.nombre)}</span>${f.error ? esc(f.error) : `<div class="m-barra"><i style="width:${(100 * f.p).toFixed(0)}%"></i></div>`}</div>`).join('');
}
function subirUno(file, fila) {
  return new Promise((res) => {
    const fd = new FormData();
    fd.append('archivo', file);
    fd.append('carpeta', M.carpeta || '');
    const x = new XMLHttpRequest();
    x.upload.onprogress = (e) => { if (e.lengthComputable) { fila.p = e.loaded / e.total; pintarSubidas(); } };
    x.onload = () => {
      if (x.status !== 200) { let m = x.statusText; try { m = JSON.parse(x.responseText).detail; } catch (e) { /* */ } fila.error = m; res(null); }
      else { fila.listo = true; res(JSON.parse(x.responseText)); }
      pintarSubidas();
    };
    x.onerror = () => { fila.error = 'Falló la subida'; pintarSubidas(); res(null); };
    x.open('POST', '/api/proyectos/subir');
    x.send(fd);
  });
}
$('#mArchivo').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const filas = files.map((f) => ({ nombre: f.name, p: 0 }));
  M.subidas = M.subidas.filter((f) => !f.listo).concat(filas);
  pintarSubidas();
  let n = 0;
  for (let i = 0; i < files.length; i++) {
    const p = await subirUno(files[i], filas[i]);
    if (!p) continue;
    n++;
    if ($('#mAuto').checked) api('/api/proyectos/analizar', { method: 'POST', body: { ids: [p.id] } }).then(sondear).catch(() => {});
  }
  M.subidas = M.subidas.filter((f) => !f.listo);
  pintarSubidas();
  if (n) { toast(n === 1 ? 'Video subido' : n + ' videos subidos'); cargarClips(); }
};

// ------------------------------------------------------------------ clip abierto: vista previa del encuadre
const video = $('#mVideo'), lienzo = $('#mLienzo'), ctx = lienzo.getContext('2d');
const ASP = { '9:16': 9 / 16, '4:5': 4 / 5, '1:1': 1, '16:9': 16 / 9 };
async function abrirClip(id) {
  M.clip = id;
  const p = M.ps.find((x) => x.id === id);
  $('#mNombre').textContent = p ? p.nombre : '';
  $('#mEnCompleta').href = '/?completa=1#' + id;
  $('#mHoja').hidden = false;
  document.body.style.overflow = 'hidden';
  try { history.pushState({ clip: id }, ''); } catch (e) { /* nada */ }  // el gesto de volver del iPhone cierra el clip
  M.p = null; M.tray = null;
  video.removeAttribute('src');
  $('#mPortada').src = '/api/proyectos/' + id + '/portada.jpg';
  try {
    M.p = await api('/api/proyectos/' + id);
  } catch (e) { toast(e.message, true); return; }
  pintarClip();
}
function pintarClip() {
  const p = M.p;
  if (!p) return;
  const listo = p.estado === 'listo';
  $('#mSinAna').hidden = listo;
  $('#mListo').hidden = !listo;
  $('#mPortada').hidden = listo;
  lienzo.hidden = !listo;
  $('#mPlay').hidden = !listo;
  $('#mTiempo').hidden = !listo;
  $('#mPrevAviso').hidden = true;
  if (!listo) { pintarAnalisis(); return; }
  const asp = (p.edicion && p.edicion.aspecto) || '9:16';
  marcar('#mAspecto', asp);
  $('#mPrev').style.aspectRatio = asp.replace(':', ' / ');
  const geo = (p.analisis && p.analisis.geo) || {};
  M.W = geo.ancho || p.info.ancho;
  M.H = geo.alto || p.info.alto;
  M.fps = p.info.fps;
  M.cortes = p.analisis.cortes;
  M.paso = p.analisis.paso;
  api('/api/proyectos/' + p.id + '/trayectoria').then((t) => { M.tray = t; dibujar(); }).catch(() => {});
  video.src = '/api/proyectos/' + p.id + '/proxy.mp4';
  video.load();
}
function tomaDe(f) {
  const c = M.cortes;
  let lo = 0, hi = c.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m] <= f) lo = m; else hi = m - 1; }
  return lo;
}
function recuadro(f) {
  const tr = M.tray, ns = tr.cx.length;
  const si = tomaDe(Math.floor(f));
  const ka = Math.min(Math.ceil(M.cortes[si] / M.paso), ns - 1);
  let kb = Math.min(ns, Math.ceil(M.cortes[si + 1] / M.paso));
  if (kb <= ka) kb = ka + 1;
  const q = clamp(f / M.paso, ka, kb - 1);
  const i0 = Math.floor(q), i1 = Math.min(i0 + 1, kb - 1), u = q - i0;
  const cw = lerp(tr.cw[i0], tr.cw[i1], u) * M.W;
  return { cx: lerp(tr.cx[i0], tr.cx[i1], u) * M.W, cy: lerp(tr.cy[i0], tr.cy[i1], u) * M.H, cw, ch: cw / tr.asp };
}
function dibujar() {
  if (!M.tray || !video.videoWidth) return;
  const r = recuadro(video.currentTime * M.fps);
  const box = $('#mPrev').getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
  if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
  const sx = video.videoWidth / M.W, sy = video.videoHeight / M.H;
  ctx.drawImage(video, (r.cx - r.cw / 2) * sx, (r.cy - r.ch / 2) * sy, r.cw * sx, r.ch * sy, 0, 0, w, h);
  const d = video.duration || 1;
  if (!M.arrastrando) $('#mBarra').value = Math.round(1000 * video.currentTime / d);
  $('#mT').textContent = dur(video.currentTime);
}
function bucle() {
  if (!M.dibujando) return;
  dibujar();
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(bucle);
  else requestAnimationFrame(bucle);
}
video.addEventListener('loadeddata', () => { video.currentTime = Math.min(0.5, (video.duration || 1) / 4); });
video.addEventListener('seeked', dibujar);
video.addEventListener('play', () => { M.dibujando = true; $('#mPlay').classList.add('pausa'); $('#mPlay').textContent = '❚❚'; bucle(); });
video.addEventListener('pause', () => { M.dibujando = false; $('#mPlay').classList.remove('pausa'); $('#mPlay').textContent = '▶'; dibujar(); });
video.addEventListener('ended', () => { video.currentTime = 0; });
video.addEventListener('error', () => { $('#mPrevAviso').hidden = false; $('#mPrevAviso').textContent = 'No se pudo cargar la vista previa'; });
$('#mPrev').onclick = () => { if (M.p && M.p.estado === 'listo') (video.paused ? video.play() : video.pause()); };
$('#mBarra').addEventListener('input', (e) => { M.arrastrando = true; video.currentTime = (video.duration || 0) * e.target.value / 1000; });
$('#mBarra').addEventListener('change', () => { M.arrastrando = false; });
$('#mVolver').onclick = () => { if (history.state && history.state.clip) history.back(); else cerrarClip(); };
function cerrarClip() {
  video.pause();
  video.removeAttribute('src');
  video.load();
  M.clip = null; M.p = null; M.tray = null;
  $('#mHoja').hidden = true;
  document.body.style.overflow = '';
}
window.addEventListener('popstate', () => { if (!$('#mHoja').hidden) cerrarClip(); });

// formato (aspecto): se guarda en la edición del clip y se recalcula el encuadre
for (const b of document.querySelectorAll('#mAspecto button')) {
  b.onclick = async () => {
    if (!M.p) return;
    marcar('#mAspecto', b.dataset.v);
    $('#mPrev').style.aspectRatio = b.dataset.v.replace(':', ' / ');
    const ed = Object.assign({}, M.p.edicion, { aspecto: b.dataset.v });
    try {
      M.tray = await api('/api/proyectos/' + M.p.id + '/edicion', { method: 'PUT', body: ed });
      M.p.edicion = ed;
      dibujar();
    } catch (e) { toast(e.message, true); }
  };
}

// analizar
function pintarAnalisis() {
  const j = M.p && analizando(M.p.id);
  $('#mAnalizar').hidden = !!j;
  $('#mAnaProg').hidden = !j;
  if (j) {
    $('#mAnaProg i').style.width = (100 * j.progreso).toFixed(0) + '%';
    $('#mAnaTxt').textContent = j.estado === 'en cola' ? 'En cola…' : (j.texto || '');
  }
}
$('#mAnalizar').onclick = async () => {
  if (!M.p) return;
  try {
    await api('/api/proyectos/analizar', { method: 'POST', body: { ids: [M.p.id] } });
    toast('Análisis en cola');
    sondear();
  } catch (e) { toast(e.message, true); }
};

// exportar
function opcionesFormato() {
  const f = (M.sis && M.sis.formatos) || [['h264', 'H.264 8 bits']];
  $('#mFormato').innerHTML = f.map(([k, n]) => `<option value="${k}">${esc(n)}${k === 'h264' ? ' (.mp4, el más compatible)' : k.startsWith('prores') ? ' (.mov)' : ' (.mp4)'}</option>`).join('');
}
try {
  const r = localStorage.getItem('regular');
  if (r === 'rapido' || r === 'apagado') $('#mReg').value = r;
} catch (e) { /* nada */ }
$('#mExportar').onclick = async () => {
  if (!M.p) return;
  const asp = (document.querySelector('#mAspecto button.on') || {}).dataset;
  const op = { aspecto: asp ? asp.v : '9:16', res: $('#mRes').value, upscale: 'ia', arreglar: true,
    fps_salida: $('#mFps').value ? Number($('#mFps').value) : null, lenta: 1, encoder: 'auto', calidad: $('#mCal').value,
    audio: $('#mAudio').checked, formato: $('#mFormato').value || 'h264', color: $('#mColor').checked, regular: $('#mReg').value };
  $('#mExportar').disabled = true;
  try {
    await api('/api/proyectos/' + M.p.id + '/render', { method: 'POST', body: op });
    toast('Exportación en cola: seguila en Trabajos');
    sondear();
  } catch (e) { toast(e.message, true); }
  $('#mExportar').disabled = false;
};

// ------------------------------------------------------------------ trabajos
function pintarTrabajos() {
  const box = $('#mTrab');
  const R = M.renders || { externos: [], cortados: [], copias: 1 };
  const js = M.trab.filter((j) => j.estado === 'corriendo' || j.estado === 'en cola' || j.tipo === 'render' || j.tipo === 'secuencia').slice(0, 12);
  const nombre = (pid) => { const p = M.ps.find((x) => x.id === pid); return p ? p.nombre : ''; };
  let h = '';
  for (const x of R.externos) {
    h += `<div class="m-tarjeta otra"><b>${esc(x.nombre)}</b><span class="sub">Renderizando en otra ventana de Retimorph</span>` +
      `<div class="m-barra"><i style="width:${(100 * (x.progreso || 0)).toFixed(0)}%"></i></div><div class="sub">${esc(x.texto || '')}</div>` +
      `<div class="m-fila"><button data-detener="${esc(x.proyecto)}">Detener</button></div></div>`;
  }
  for (const j of js) {
    const activo = j.estado === 'corriendo' || j.estado === 'en cola';
    const tit = j.tipo === 'analizar' ? 'Análisis' : j.tipo === 'secuencia' ? 'Secuencia' : j.tipo === 'sincronizar' ? 'Sincronizar giroscopio' : 'Render';
    const r = j.resultado;
    h += `<div class="m-tarjeta${j.estado === 'error' ? ' error' : ''}"><b>${tit} · ${esc(nombre(j.proyecto) || (j.datos && j.datos.aspecto) || '')}</b>` +
      `<span class="sub">${j.pausado && j.estado === 'corriendo' ? 'en pausa' : j.estado}</span>` +
      (activo ? `<div class="m-barra"><i style="width:${(100 * j.progreso).toFixed(1)}%"></i></div>` : '') +
      `<div class="sub">${esc(j.texto || '')}</div>` +
      (activo ? `<div class="m-fila">${j.estado === 'corriendo' ? `<button data-pausa="${j.id}" data-v="${j.pausado ? 0 : 1}">${j.pausado ? '▶ Seguir' : '⏸ Pausar'}</button>` : ''}` +
        `<button data-cancel="${j.id}">Cancelar</button></div>` : '') +
      (j.estado === 'listo' && r && r.nombre ? `<div class="m-fila"><button data-ver="${esc(r.nombre)}">▶ Ver el video</button></div>` : '') + '</div>';
  }
  for (const x of R.cortados) {
    const pct = Math.round(100 * x.avance.fraccion);
    h += `<div class="m-tarjeta"><b>Render a medias · ${esc(x.nombre)}</b><span class="sub">${pct} % hecho</span>` +
      `<div class="m-barra"><i style="width:${pct}%"></i></div>` +
      `<div class="m-fila"><button data-retomar="${esc(x.proyecto)}">Retomar</button><button data-descartar="${esc(x.proyecto)}">Descartar</button></div></div>`;
  }
  box.innerHTML = h || '<p class="m-vacio">Nada en curso.</p>';
  const n = M.trab.filter((j) => j.estado === 'corriendo' || j.estado === 'en cola').length + R.externos.length;
  $('#mInsignia').hidden = !n;
  $('#mInsignia').textContent = n;
}
$('#mTrab').addEventListener('click', async (e) => {
  const d = e.target.dataset;
  try {
    if (d.cancel) await api('/api/trabajos/' + d.cancel + '/cancelar', { method: 'POST' });
    if (d.pausa) await api('/api/trabajos/' + d.pausa + '/pausa', { method: 'POST', body: { pausado: d.v === '1' } });
    if (d.detener && confirm('¿Detener ese render? Lo ya hecho queda guardado y después podés retomarlo.')) await api('/api/renders/detener', { method: 'POST', body: { proyecto: d.detener } });
    if (d.retomar) {
      const x = M.renders.cortados.find((c) => c.proyecto === d.retomar);
      if (x) { await api('/api/proyectos/' + x.proyecto + '/render', { method: 'POST', body: x.op }); toast('Retomando el render'); }
    }
    if (d.descartar && confirm('¿Descartar lo que ya estaba renderizado? Se borra y el próximo render empieza de cero.')) {
      await api('/api/proyectos/' + d.descartar + '/render_pendiente', { method: 'DELETE' });
    }
    if (d.ver) { irA('pVideos'); M.verVideo = d.ver; }
  } catch (er) { toast(er.message, true); }
  sondear();
});

// ------------------------------------------------------------------ videos exportados
async function cargarVideos() {
  M.salidas = await api('/api/salidas').catch(() => []);
  const box = $('#mVideos');
  if (!M.salidas.length) { box.innerHTML = '<p class="m-vacio">Todavía no exportaste nada.</p>'; return; }
  box.innerHTML = M.salidas.slice(0, 30).map((s) => {
    const n = encodeURIComponent(s.nombre);
    return `<div class="m-tarjeta m-video" data-n="${esc(s.nombre)}"><img loading="lazy" alt="" src="/api/salidas/${n}/miniatura.jpg">` +
      `<div><b>${esc(s.nombre)}</b><span class="sub">${s.mb} MB · ${new Date(s.fecha * 1000).toLocaleString()}</span></div>` +
      `<div class="m-fila"><button data-reproducir="${esc(s.nombre)}">▶ Ver</button><a class="m-boton" href="/salidas/${n}?descargar=1" download>⬇ Guardar</a></div></div>`;
  }).join('');
  if (M.verVideo) { reproducir(M.verVideo); M.verVideo = null; }
}
function reproducir(nombre) {
  for (const v of document.querySelectorAll('#mVideos video')) v.remove();
  const d = [...document.querySelectorAll('#mVideos .m-video')].find((x) => x.dataset.n === nombre);
  if (!d) return;
  const v = document.createElement('video');
  v.controls = true;
  v.playsInline = true;
  v.src = '/salidas/' + encodeURIComponent(nombre);
  d.insertBefore(v, d.querySelector('.m-fila'));
  v.play().catch(() => {});
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('#mVideos').addEventListener('click', (e) => {
  const n = e.target.dataset.reproducir;
  if (n) reproducir(n);
});

// ------------------------------------------------------------------ estado (cada poco: más seguido si hay algo en curso)
async function sondear() {
  clearTimeout(M.poll);
  let activo = false;
  try {
    const antes = Object.fromEntries(M.trab.map((j) => [j.id, j.estado]));
    M.trab = await api('/api/trabajos');
    M.renders = await api('/api/renders').catch(() => M.renders);
    activo = M.trab.some((j) => j.estado === 'corriendo' || j.estado === 'en cola') || !!(M.renders && M.renders.externos.length);
    let recargar = false;
    for (const j of M.trab) {
      if (antes[j.id] && antes[j.id] !== j.estado && j.estado === 'listo') {
        if (j.tipo === 'analizar') { recargar = true; if (M.p && M.p.id === j.proyecto) M.p = await api('/api/proyectos/' + j.proyecto); }
        if (j.tipo === 'render' || j.tipo === 'secuencia') toast('Video listo: ' + j.resultado.nombre);
      }
      if (antes[j.id] && antes[j.id] !== j.estado && j.estado === 'error') toast(j.texto, true);
    }
    if (recargar) { await cargarClips(); if (M.p) pintarClip(); }
    pintarEstados();
    if (M.p && M.p.estado !== 'listo') pintarAnalisis();
    pintarTrabajos();  // también actualiza el número de la pestaña
    $('#mEstado').className = 'm-estado ' + (activo ? 'ocupado' : 'ok');
    $('#mEstado').title = activo ? 'Trabajando' : 'Conectado a la PC';
  } catch (e) {
    $('#mEstado').className = 'm-estado mal';
    $('#mEstado').title = 'Sin conexión con la PC';
  }
  M.poll = setTimeout(sondear, activo ? 1500 : 5000);
}

// ------------------------------------------------------------------ arranque
(async function () {
  try { M.sis = await api('/api/sistema'); } catch (e) { toast('No hay conexión con la PC: ' + e.message, true); }
  opcionesFormato();
  await cargarClips();
  sondear();
})();

// apariencia elegida en el programa de la PC (fondo claro u oscuro y color de acento)
api('/api/preferencias').then((p) => {
  if (!p || !p.tema) return;
  const r = document.documentElement;
  if (p.tema === 'claro') r.setAttribute('data-tema', 'claro'); else r.removeAttribute('data-tema');
  if (p.acento && p.acento !== 'verde') r.setAttribute('data-acento', p.acento); else r.removeAttribute('data-acento');
  try { localStorage.setItem('tema', p.tema); localStorage.setItem('acento', p.acento || 'verde'); } catch (e) { /* nada */ }
}).catch(() => {});
