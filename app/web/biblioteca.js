'use strict';
/* Biblioteca de clips (pantalla de inicio): agregar varios videos a la vez (subiéndolos, desde la carpeta entrada o
   con la ruta de un archivo o de una carpeta), ordenarlos en carpetas (cada carpeta es un proyecto con sus clips y sus
   secuencias), analizarlos en tanda y armar secuencias. Grilla en tres tamaños o lista; un toque abre el clip; con el
   círculo (o con algo ya seleccionado) se seleccionan varios; clic derecho o ⋯ muestran las acciones. */
const BIB = { ps: [], carpetas: [], carpeta: null, filtro: 'todos', q: '', sel: new Set(), ult: null, entrada: [],
  subidas: [], estados: '', vista: 'grilla', tam: 'normal', orden: 'recientes', abiertas: new Set() };

function leerPref(k, def) { try { const v = localStorage.getItem(k); return v === null ? def : v; } catch (e) { return def; } }
function guardarPref(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* nada */ } }
BIB.vista = leerPref('bib.vista', 'grilla');
BIB.tam = leerPref('bib.tam', 'normal');
BIB.orden = leerPref('bib.orden', 'recientes');
try { BIB.abiertas = new Set(JSON.parse(leerPref('bib.abiertas', '[]'))); } catch (e) { /* nada */ }

function autoAnalizar() { return $('#chkAutoAnalizar').checked; }
$('#chkAutoAnalizar').checked = leerPref('autoAnalizar', '1') === '1';
$('#chkAutoAnalizar').onchange = (e) => guardarPref('autoAnalizar', e.target.checked ? '1' : '0');

function durClip(t) {
  t = Math.max(0, t || 0);
  const m = Math.floor(t / 60), s = Math.round(t - m * 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}
function trabajoDe(pid) {
  return (S.trabajos || []).find((j) => j.proyecto === pid && (j.tipo === 'analizar' || j.tipo === 'sincronizar') &&
    (j.estado === 'en cola' || j.estado === 'corriendo'));
}
function errorDe(pid) {
  const j = (S.trabajos || []).find((x) => x.proyecto === pid && x.tipo === 'analizar');
  return j && j.estado === 'error' ? j : null;
}
function pendiente(p) { return !p.falta && p.estado !== 'listo'; }  // sin analizar, en cola o analizándose
function fechaCorta(t) {
  try { return new Date(t * 1000).toLocaleDateString(I18N.idioma === 'en' ? 'en-US' : 'es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' }); } catch (e) { return ''; }
}

// ------------------------------------------------------------------ carga
async function cargarBiblioteca() {
  const [ps, cs] = await Promise.all([api('/api/proyectos').catch(() => []), api('/api/carpetas').catch(() => [])]);
  BIB.ps = ps;
  BIB.carpetas = cs;
  for (const id of [...BIB.sel]) if (!ps.some((p) => p.id === id)) BIB.sel.delete(id);
  if (BIB.carpeta && !cs.includes(BIB.carpeta)) BIB.carpeta = null;
  pintarBiblioteca();
}
async function cargarEntrada() {  // la llama app.js al arrancar
  await cargarBiblioteca();
  BIB.entrada = await api('/api/entrada').catch(() => []);
  pintarEntrada();
  if (!BIB.ps.length) $('#bibAgregar').hidden = false;
}
function abrirBiblioteca() {
  mostrar('vistaInicio');
  location.hash = '';
  cargarEntrada();
  if (typeof cargarListaSecuencias === 'function') cargarListaSecuencias();
}

// ------------------------------------------------------------------ dibujo
function visibles() {
  const q = BIB.q.trim().toLowerCase();
  const l = BIB.ps.filter((p) => (BIB.carpeta === null || (p.carpeta || '') === BIB.carpeta) &&
    (BIB.filtro === 'todos' || (BIB.filtro === 'listos' ? p.estado === 'listo' : p.estado !== 'listo')) &&
    (!q || p.nombre.toLowerCase().includes(q)));
  const o = BIB.orden;
  if (o === 'nombre') l.sort((a, b) => a.nombre.localeCompare(b.nombre, undefined, { numeric: true, sensitivity: 'base' }));
  else if (o === 'duracion') l.sort((a, b) => (b.duracion || 0) - (a.duracion || 0));
  else if (o === 'antiguos') l.sort((a, b) => a.creado - b.creado);
  else l.sort((a, b) => b.creado - a.creado);
  return l;
}
function clipsDe(c) { return c === null ? BIB.ps : BIB.ps.filter((p) => (p.carpeta || '') === c); }
function chipPend(l) {
  const n = l.filter(pendiente).length;
  return n ? `<i class="pend" title="${n} sin analizar">${n}</i>` : '';
}
function secsDe(c) { return ((typeof SQ !== 'undefined' && SQ.lista) || []).filter((s) => (s.carpeta || '') === c); }
function secActiva() {
  if (typeof SQ !== 'undefined' && SQ.s) return SQ.s.id;
  return leerPref('secUltima', null);
}
function filaSec(s) {
  const j = (S.trabajos || []).find((x) => x.proyecto === 'sec:' + s.id && (x.estado === 'corriendo' || x.estado === 'en cola'));
  const act = secActiva() === s.id;
  const abierta = act && !$('#vistaSecuencia').hidden;
  const est = j ? `<i class="sec-trab" title="${j.estado === 'corriendo' ? 'Renderizando' : 'En cola para renderizar'}">${j.estado === 'corriendo' ? Math.round(100 * j.progreso) + ' %' : '⏳'}</i>` : '';
  return `<div class="nodo nodo-sec${act ? ' activa' : ''}${abierta ? ' abierta' : ''}" data-sec="${s.id}" draggable="true" role="button" tabindex="0"
    title="${esc(s.nombre)} · ${s.clips} ${s.clips === 1 ? 'clip' : 'clips'}${act ? ' · última abierta' : ''}">
    <span class="n-ico">🎞</span><span class="n-nom">${esc(s.nombre)}</span>${est}<span class="n-cant">${s.clips}</span>
    <button class="n-mas" data-menu="sec" title="Acciones de la secuencia" aria-label="Acciones">⋯</button></div>`;
}
function pintarArbol() {
  // biblioteca: todos y sin carpeta
  const sin = clipsDe('');
  let h = `<div class="nodo${BIB.carpeta === null ? ' on' : ''}" data-c="*" role="button" tabindex="0"><span class="n-ico">📚</span>` +
    `<span class="n-nom">Todos los clips</span>${chipPend(BIB.ps)}<span class="n-cant">${BIB.ps.length}</span>` +
    '<button class="n-mas" data-menu="carpeta" title="Acciones" aria-label="Acciones">⋯</button></div>';
  if (BIB.carpetas.length) {
    h += `<div class="nodo${BIB.carpeta === '' ? ' on' : ''}" data-c="" role="button" tabindex="0"><span class="n-ico">📄</span>` +
      `<span class="n-nom">Sin carpeta</span>${chipPend(sin)}<span class="n-cant">${sin.length}</span>` +
      '<button class="n-mas" data-menu="carpeta" title="Acciones" aria-label="Acciones">⋯</button></div>';
  }
  $('#bibRaiz').innerHTML = h;
  // carpetas, cada una con sus secuencias adentro
  h = '';
  for (const c of BIB.carpetas) {
    const cl = clipsDe(c), ss = secsDe(c);
    const ab = BIB.abiertas.has(c) || BIB.carpeta === c;
    h += `<div class="nodo nodo-carp${BIB.carpeta === c ? ' on' : ''}" data-c="${esc(c)}" role="button" tabindex="0" title="${esc(c)}: ${cl.length} clips${ss.length ? ', ' + ss.length + ' secuencias' : ''}">` +
      `<button class="n-flecha${ss.length ? '' : ' vacia'}" data-flecha aria-label="Mostrar u ocultar las secuencias" aria-expanded="${ab}">${ss.length ? (ab ? '▾' : '▸') : ''}</button>` +
      `<span class="n-ico">${ab && ss.length ? '📂' : '📁'}</span><span class="n-nom">${esc(c)}</span>${chipPend(cl)}<span class="n-cant">${cl.length}</span>` +
      '<button class="n-mas" data-menu="carpeta" title="Acciones de la carpeta" aria-label="Acciones">⋯</button></div>';
    if (ss.length && ab) h += '<div class="arbol-hijos">' + ss.map(filaSec).join('') + '</div>';
  }
  $('#bibCarpetas').innerHTML = h || '<p class="vacio mini">Todavía no hay carpetas. Con <b>＋</b> armás una.</p>';
  const sueltas = secsDe('');
  $('#listaSecuencias').innerHTML = sueltas.length ? sueltas.map(filaSec).join('') :
    `<p class="vacio mini">${(SQ.lista || []).length ? 'Todas las secuencias están en carpetas.' : 'Todavía no armaste ninguna secuencia.'}</p>`;
}
function pintarCarpetas() { pintarArbol(); }  // compatibilidad
function detalleClip(p) {
  return [p.ancho && p.alto ? p.ancho + '×' + p.alto : '', p.fps ? (+p.fps).toFixed(p.fps % 1 ? 2 : 0) + ' fps' : '']
    .filter(Boolean).join(' · ') + (p.giro ? ' · 🧭' : '');
}
function pintarBiblioteca() {
  pintarArbol();
  $('#bibTitulo').textContent = BIB.carpeta === null ? 'Todos los clips' : BIB.carpeta === '' ? 'Sin carpeta' : BIB.carpeta;
  $('#btnCarpetaAcc').hidden = BIB.carpeta === null;
  marcarSeg('#bibTam', BIB.tam);
  marcarSeg('#bibVista', BIB.vista);
  $('#bibTam').hidden = BIB.vista === 'lista';
  $('#bibOrden').value = BIB.orden;
  const vs = visibles();
  $('#bibCuenta').textContent = vs.length + (vs.length === 1 ? ' clip' : ' clips');
  const g = $('#bibGrilla');
  g.className = 'bib-grilla ' + (BIB.vista === 'lista' ? 'v-lista' : 't-' + BIB.tam);
  const enTodos = BIB.carpeta === null;
  let h = BIB.vista === 'lista' && vs.length ? '<div class="bl-cab"><span></span><span>Nombre</span><span>Duración</span><span>Video</span>' +
    '<span>Carpeta</span><span>Estado</span><span>Agregado</span><span></span></div>' : '';
  for (const p of vs) {
    const mini = `<div class="bib-mini"><img loading="lazy" alt="" src="/api/proyectos/${p.id}/portada.jpg?v=${Math.round(p.creado)}">` +
      '<button class="bib-chk" title="Seleccionar" aria-label="Seleccionar">✓</button>' +
      `<span class="bib-dur">${durClip(p.duracion)}</span>${BIB.vista === 'lista' ? '' : '<span class="bib-est"></span>'}<i class="bib-prog"></i></div>`;
    const sel = BIB.sel.has(p.id) ? ' sel' : '';
    if (BIB.vista === 'lista') {
      h += `<div class="bib-clip bl-fila${sel}" data-id="${p.id}" draggable="true">${mini}` +
        `<b class="bl-nom" title="${esc(p.nombre)}">${esc(p.nombre)}</b><span class="bl-c">${durClip(p.duracion)}</span>` +
        `<span class="bl-c sub">${detalleClip(p)}</span><span class="bl-c sub">${p.carpeta ? '📁 ' + esc(p.carpeta) : '—'}</span>` +
        `<span class="bl-c"><span class="bib-est"></span></span><span class="bl-c sub">${fechaCorta(p.creado)}</span>` +
        '<button class="n-mas bl-mas" data-menu="clip" title="Acciones del clip" aria-label="Acciones">⋯</button></div>';
    } else {
      h += `<div class="bib-clip${sel}" data-id="${p.id}" draggable="true">${mini}` +
        `<div class="bib-info"><b title="${esc(p.nombre)}">${esc(p.nombre)}</b>` +
        '<button class="n-mas" data-menu="clip" title="Acciones del clip" aria-label="Acciones">⋯</button>' +
        `<span class="sub mini">${detalleClip(p)}${enTodos && p.carpeta ? ' · 📁 ' + esc(p.carpeta) : ''}</span></div></div>`;
    }
  }
  g.innerHTML = h;
  $('#bibVacio').hidden = BIB.ps.length > 0;
  if (!vs.length && BIB.ps.length) g.innerHTML = '<p class="vacio">No hay clips con ese filtro.</p>';
  BIB.estados = '';
  pintarEstados();
  pintarBarra();
}
// estados de análisis (se actualiza seguido sin volver a dibujar la grilla)
function pintarEstados() {
  let firma = '';
  let pend = 0;
  for (const p of visibles()) {
    const j = trabajoDe(p.id), er = errorDe(p.id);
    const est = p.falta ? 'falta' : j ? (j.estado === 'corriendo' ? 'corre' : 'cola') : p.estado === 'listo' ? 'listo' : er ? 'error' : 'sin';
    if (est === 'sin') pend++;
    firma += p.id + est;
    const d = document.querySelector('.bib-clip[data-id="' + p.id + '"]');
    if (!d) continue;
    const b = d.querySelector('.bib-est'), pr = d.querySelector('.bib-prog');
    b.className = 'bib-est e-' + est;
    b.textContent = { falta: 'Falta el video', corre: Math.round(100 * (j ? j.progreso : 0)) + ' %', cola: 'En cola', listo: '✓ Analizado',
      error: 'Error', sin: 'Sin analizar' }[est];
    b.title = est === 'corre' ? (j.texto || '') : est === 'error' ? (er.error || '') : '';
    pr.style.width = est === 'corre' ? (100 * j.progreso).toFixed(1) + '%' : '0';
  }
  const bp = $('#btnAnalizarPend');
  bp.hidden = !pend;
  bp.textContent = '⚙ Analizar los ' + pend + ' sin analizar';
  const np = clipsDe(BIB.carpeta).filter(pendiente).length;
  $('#bibPend').hidden = !np;
  $('#bibPend').textContent = np + (np === 1 ? ' pendiente de análisis' : ' pendientes de análisis');
  return firma;
}
function pintarBarra() {
  const n = BIB.sel.size;
  $('#bibBarra').hidden = !n;
  $('#bibGrilla').classList.toggle('seleccionando', n > 0);
  if (!n) return;
  $('#bibSelN').textContent = n + (n === 1 ? ' seleccionado' : ' seleccionados');
  $('#bibMover').innerHTML = '<option value="">📁 Mover a…</option><option value="__sin__">Sin carpeta</option>' +
    BIB.carpetas.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('') + '<option value="__nueva__">+ Carpeta nueva…</option>';
  const secs = (typeof SQ !== 'undefined' && SQ.lista) || [];
  $('#bibASec').innerHTML = '<option value="">🎞 Agregar a secuencia…</option>' +
    secs.map((s) => `<option value="${s.id}">${esc(s.nombre)}${s.carpeta ? ' · 📁 ' + esc(s.carpeta) : ''}</option>`).join('');
  $('#bibASec').hidden = !secs.length;
}
function pintarEntrada() {
  const box = $('#listaEntrada');
  const l = BIB.entrada;
  $('#btnEntradaTodos').hidden = !l.some((v) => !v.proyecto);
  if (!l.length) { box.innerHTML = '<p class="vacio">No hay videos en la carpeta de entrada.</p>'; return; }
  box.innerHTML = '';
  for (const v of l) {
    const b = document.createElement('button');
    b.innerHTML = `<span>${esc(v.nombre)}</span><span class="sub">${v.proyecto ? '✓ agregado' : v.mb + ' MB'}</span>`;
    if (v.proyecto) b.classList.add('ya');
    b.onclick = () => (v.proyecto ? abrir(v.proyecto).catch((e) => toast(e.message, true)) : agregarRutas([v.ruta]));
    box.appendChild(b);
  }
}

// ------------------------------------------------------------------ agregar videos
function carpetaDestino() { return BIB.carpeta || ''; }
async function analizarIds(ids, rehacer) {
  if (!ids.length) return;
  try {
    const r = await api('/api/proyectos/analizar', { method: 'POST', body: { ids, rehacer: !!rehacer } });
    if (r.length) toast(r.length === 1 ? 'Análisis en cola' : r.length + ' análisis en cola (van uno detrás de otro)');
    pollTrabajos();
    setTimeout(pintarEstados, 300);
  } catch (e) { toast(e.message, true); }
}
async function agregarRutas(rutas) {
  const nuevos = [];
  for (const ruta of rutas) {
    try {
      const r = await api('/api/proyectos/ruta', { method: 'POST', body: { ruta, carpeta: carpetaDestino() } });
      if (r.varios) {
        nuevos.push(...r.varios);
        if (r.errores && r.errores.length) toast('No pude leer: ' + r.errores.join(' · '), true);
        if (r.carpeta) BIB.carpeta = r.carpeta;
        if (!r.varios.length) toast('Esos videos ya estaban en la biblioteca');
      } else nuevos.push(r);
    } catch (e) { toast(e.message, true); }
  }
  await despuesDeAgregar(nuevos);
}
async function despuesDeAgregar(nuevos) {
  if (!nuevos.length) return;
  toast(nuevos.length === 1 ? 'Agregado: ' + nuevos[0].nombre : nuevos.length + ' videos agregados');
  if (autoAnalizar()) await analizarIds(nuevos.map((p) => p.id));
  await cargarProyectos();
  await cargarBiblioteca();
  BIB.entrada = await api('/api/entrada').catch(() => []);
  pintarEntrada();
}
function subirUno(file, fila) {
  return new Promise((res) => {
    const fd = new FormData();
    fd.append('archivo', file);
    fd.append('carpeta', carpetaDestino());
    const xhr = new XMLHttpRequest();
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) { fila.p = e.loaded / e.total; pintarSubidas(); } };
    xhr.onload = () => {
      if (xhr.status !== 200) {
        let m = xhr.statusText;
        try { m = JSON.parse(xhr.responseText).detail; } catch (e) { /* */ }
        fila.error = m;
        res(null);
      } else { fila.p = 1; fila.listo = true; res(JSON.parse(xhr.responseText)); }
      pintarSubidas();
    };
    xhr.onerror = () => { fila.error = 'Falló la subida'; pintarSubidas(); res(null); };
    xhr.open('POST', '/api/proyectos/subir');
    xhr.send(fd);
  });
}
function pintarSubidas() {
  const box = $('#bibSubidas');
  const activas = BIB.subidas.filter((f) => !f.listo || f.error);
  box.innerHTML = activas.map((f) => `<div class="bib-sub${f.error ? ' error' : ''}"><span>${esc(f.nombre)}</span>` +
    (f.error ? `<span class="sub">${esc(f.error)}</span>` : `<div class="prog-barra"><i style="width:${(100 * f.p).toFixed(0)}%"></i></div>`) + '</div>').join('');
}
async function subirVarios(files) {
  const vids = [...files].filter((f) => /^video\//.test(f.type) || /\.(mp4|mov|mkv|avi|m4v|mts|insv|lrv|webm)$/i.test(f.name));
  if (!vids.length) { toast('Eso no parece un video', true); return; }
  const filas = vids.map((f) => ({ nombre: f.name, p: 0 }));
  BIB.subidas = BIB.subidas.filter((f) => !f.listo).concat(filas);
  pintarSubidas();
  const nuevos = [];
  for (let i = 0; i < vids.length; i++) {
    const p = await subirUno(vids[i], filas[i]);
    if (p) {
      nuevos.push(p);
      if (autoAnalizar()) analizarIds([p.id]);  // el primero ya se analiza mientras suben los demás
    }
  }
  BIB.subidas = BIB.subidas.filter((f) => !f.listo);
  pintarSubidas();
  if (nuevos.length) {
    toast(nuevos.length === 1 ? 'Agregado: ' + nuevos[0].nombre : nuevos.length + ' videos agregados');
    await cargarProyectos();
    await cargarBiblioteca();
  }
}
$('#btnAgregarVideos').onclick = () => {
  const p = $('#bibAgregar');
  p.hidden = !p.hidden;
  if (!p.hidden) api('/api/entrada').then((l) => { BIB.entrada = l; pintarEntrada(); }).catch(() => {});
};
$('#inpArchivo').onchange = (e) => { if (e.target.files.length) subirVarios(e.target.files); e.target.value = ''; };
const zonaB = $('#zonaSoltar');
zonaB.addEventListener('dragover', (e) => { e.preventDefault(); zonaB.classList.add('encima'); });
zonaB.addEventListener('dragleave', () => zonaB.classList.remove('encima'));
zonaB.addEventListener('drop', (e) => { e.preventDefault(); zonaB.classList.remove('encima'); if (e.dataTransfer.files.length) subirVarios(e.dataTransfer.files); });
// soltar archivos en cualquier lugar de la biblioteca
$('#vistaInicio').addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
$('#vistaInicio').addEventListener('drop', (e) => {
  if (e.target.closest('#zonaSoltar') || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  subirVarios(e.dataTransfer.files);
});
$('#formRuta').onsubmit = (e) => { e.preventDefault(); const r = $('#inpRuta').value.trim(); if (r) { agregarRutas([r]); $('#inpRuta').value = ''; } };
$('#btnEntradaTodos').onclick = () => agregarRutas(BIB.entrada.filter((v) => !v.proyecto).map((v) => v.ruta));

// ------------------------------------------------------------------ grilla: abrir, seleccionar
function alternar(id, rango) {
  const vs = visibles().map((p) => p.id);
  if (rango && BIB.ult && vs.includes(BIB.ult)) {
    const [a, b] = [vs.indexOf(BIB.ult), vs.indexOf(id)].sort((x, y) => x - y);
    for (const x of vs.slice(a, b + 1)) BIB.sel.add(x);
  } else if (BIB.sel.has(id)) BIB.sel.delete(id);
  else BIB.sel.add(id);
  BIB.ult = id;
  for (const d of document.querySelectorAll('.bib-clip')) d.classList.toggle('sel', BIB.sel.has(d.dataset.id));
  pintarBarra();
}
function abrirClip(id) {
  const p = BIB.ps.find((x) => x.id === id);
  if (p && p.falta) { toast('No encuentro el video original de este clip (¿se movió o se borró?)', true); return; }
  abrir(id).catch((er) => toast(er.message, true));
}
$('#bibGrilla').addEventListener('click', (e) => {
  const d = e.target.closest('.bib-clip');
  if (!d) return;
  const id = d.dataset.id;
  if (e.target.closest('[data-menu]')) { menuClip(id, e.target.closest('[data-menu]')); return; }
  if (e.target.closest('.bib-chk') || BIB.sel.size || e.shiftKey || e.ctrlKey || e.metaKey) { alternar(id, e.shiftKey); return; }
  abrirClip(id);
});
$('#bibGrilla').addEventListener('contextmenu', (e) => {
  const d = e.target.closest('.bib-clip');
  if (!d) return;
  e.preventDefault();
  menuClip(d.dataset.id, { x: e.clientX, y: e.clientY });
});
document.addEventListener('keydown', (e) => {
  if ($('#vistaInicio').hidden) return;
  if (e.key === 'Escape') {
    if (!$('#menuCtx').hidden) cerrarMenu();
    else if (BIB.sel.size) { BIB.sel.clear(); pintarBiblioteca(); }
  }
});

// ------------------------------------------------------------------ arrastrar: clips a carpetas o secuencias, secuencias a carpetas
function marcarDestino(el) { for (const x of document.querySelectorAll('.arbol .destino')) if (x !== el) x.classList.remove('destino'); if (el) el.classList.add('destino'); }
$('#bibGrilla').addEventListener('dragstart', (e) => {
  const d = e.target.closest('.bib-clip');
  if (!d) return;
  if (!BIB.sel.has(d.dataset.id)) { BIB.sel.clear(); alternar(d.dataset.id); }
  e.dataTransfer.setData('text/x-clips', [...BIB.sel].join(','));
  e.dataTransfer.effectAllowed = 'copyMove';
  const n = BIB.sel.size;
  if (n > 1) {  // fantasma con la cantidad
    const g = document.createElement('div');
    g.className = 'arrastre-n'; g.textContent = n + ' clips';
    document.body.appendChild(g);
    e.dataTransfer.setDragImage(g, 20, 14);
    setTimeout(() => g.remove(), 0);
  }
  document.body.classList.add('arrastrando-clips');
});
$('#bibArbol').addEventListener('dragstart', (e) => {
  const d = e.target.closest('[data-sec]');
  if (!d) return;
  e.dataTransfer.setData('text/x-sec', d.dataset.sec);
  e.dataTransfer.effectAllowed = 'move';
  document.body.classList.add('arrastrando-sec');
});
document.addEventListener('dragend', () => { document.body.classList.remove('arrastrando-clips', 'arrastrando-sec'); marcarDestino(null); });
function destinoDe(e) {
  const ts = [...e.dataTransfer.types];
  const clips = ts.includes('text/x-clips'), sec = ts.includes('text/x-sec');
  if (!clips && !sec) return null;
  const nodoSec = e.target.closest('[data-sec]');
  if (clips && nodoSec) return { el: nodoSec, sec: nodoSec.dataset.sec };
  const nodo = e.target.closest('[data-c]');
  if (!nodo || nodo.dataset.c === '*') return null;
  // soltar una secuencia en la lista de secuencias sueltas = sacarla de su carpeta
  return { el: nodo.id === 'listaSecuencias' ? nodo : nodo, carpeta: nodo.dataset.c, soloSec: nodo.id === 'listaSecuencias' };
}
$('#bibArbol').addEventListener('dragover', (e) => {
  const d = destinoDe(e);
  if (!d || (d.soloSec && ![...e.dataTransfer.types].includes('text/x-sec'))) { marcarDestino(null); return; }
  e.preventDefault();
  marcarDestino(d.el);
});
$('#bibArbol').addEventListener('dragleave', (e) => { if (!e.relatedTarget || !$('#bibArbol').contains(e.relatedTarget)) marcarDestino(null); });
$('#bibArbol').addEventListener('drop', async (e) => {
  const d = destinoDe(e);
  marcarDestino(null);
  if (!d) return;
  e.preventDefault();
  const ids = (e.dataTransfer.getData('text/x-clips') || '').split(',').filter(Boolean);
  const sid = e.dataTransfer.getData('text/x-sec');
  if (ids.length && d.sec) await sumarASecuencia(d.sec, ids, false);
  else if (ids.length && !d.soloSec) await moverA(ids, d.carpeta);
  else if (sid) await moverSec(sid, d.carpeta);
});

// ------------------------------------------------------------------ árbol: elegir carpeta, abrir secuencia, plegar
$('#bibArbol').addEventListener('click', (e) => {
  const mas = e.target.closest('[data-menu]');
  const nSec = e.target.closest('[data-sec]');
  const nCarp = e.target.closest('[data-c]:not(.arbol-lista)');
  if (mas && nSec) { menuSec(nSec.dataset.sec, mas); return; }
  if (mas && nCarp) { menuCarpeta(nCarp.dataset.c === '*' ? null : nCarp.dataset.c, mas); return; }
  if (e.target.closest('[data-flecha]') && nCarp) {
    const c = nCarp.dataset.c;
    if (BIB.abiertas.has(c)) BIB.abiertas.delete(c); else BIB.abiertas.add(c);
    if (BIB.carpeta === c && !BIB.abiertas.has(c)) BIB.abiertas.add(c);
    guardarPref('bib.abiertas', JSON.stringify([...BIB.abiertas]));
    pintarArbol();
    return;
  }
  if (nSec) { abrirSecuencia(nSec.dataset.sec).catch((er) => toast(er.message, true)); return; }
  if (nCarp) {
    BIB.carpeta = nCarp.dataset.c === '*' ? null : nCarp.dataset.c;
    BIB.sel.clear();
    if (!$('#vistaInicio').hidden) pintarBiblioteca();
  }
});
$('#bibArbol').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.nodo')) { e.preventDefault(); e.target.click(); }
});
$('#bibArbol').addEventListener('contextmenu', (e) => {
  const nSec = e.target.closest('[data-sec]'), nCarp = e.target.closest('.nodo[data-c]');
  if (!nSec && !nCarp) return;
  e.preventDefault();
  const pos = { x: e.clientX, y: e.clientY };
  if (nSec) menuSec(nSec.dataset.sec, pos); else menuCarpeta(nCarp.dataset.c === '*' ? null : nCarp.dataset.c, pos);
});

// ------------------------------------------------------------------ menú contextual
function cerrarMenu() { const m = $('#menuCtx'); m.hidden = true; m.innerHTML = ''; }
function abrirMenu(donde, titulo, items) {
  const m = $('#menuCtx');
  const pintar = (lista, tit, atras) => {
    m.innerHTML = (tit ? `<div class="mc-tit">${atras ? '<button class="mc-atras" aria-label="Volver">‹</button>' : ''}<span>${esc(tit)}</span></div>` : '') +
      lista.map((it, i) => (it === '-' ? '<hr>' : `<button role="menuitem" data-i="${i}" class="${it.peligro ? 'peligro' : ''}"${it.off ? ' disabled' : ''}>` +
        `<span class="mc-ico">${it.ico || ''}</span><span>${esc(it.t)}</span>${it.sub ? '<span class="mc-sub">›</span>' : ''}${it.nota ? `<span class="mc-nota">${esc(it.nota)}</span>` : ''}</button>`)).join('');
    m.onclick = (e) => {
      if (e.target.closest('.mc-atras')) { pintar(items, titulo, false); return; }
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      const it = lista[+b.dataset.i];
      if (it.sub) { pintar(it.sub(), it.t, true); return; }
      cerrarMenu();
      Promise.resolve(it.fn()).catch((er) => toast(er.message, true));
    };
  };
  pintar(items, titulo, false);
  m.hidden = false;
  let x, y;
  if (donde instanceof Element) { const r = donde.getBoundingClientRect(); x = r.right - 4; y = r.bottom + 2; } else { x = donde.x; y = donde.y; }
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(6, Math.min(x, innerWidth - mw - 6)) + 'px';
  m.style.top = Math.max(6, Math.min(y, innerHeight - mh - 6)) + 'px';
  const b0 = m.querySelector('button[data-i]:not(:disabled)');
  if (b0) b0.focus({ preventScroll: true });
}
document.addEventListener('mousedown', (e) => { if (!$('#menuCtx').hidden && !e.target.closest('#menuCtx')) cerrarMenu(); });
window.addEventListener('blur', cerrarMenu);
window.addEventListener('resize', cerrarMenu);
document.addEventListener('scroll', cerrarMenu, true);
function itemsMoverA(actual, fn) {
  return () => [{ t: 'Sin carpeta', ico: '📄', off: actual === '', fn: () => fn('') }]
    .concat(BIB.carpetas.map((c) => ({ t: c, ico: '📁', off: actual === c, fn: () => fn(c) })))
    .concat(['-', { t: 'Carpeta nueva…', ico: '＋', fn: () => { const n = (prompt('Nombre de la carpeta nueva') || '').trim(); if (n) return fn(n); } }]);
}
function menuClip(id, donde) {
  if (!BIB.sel.has(id)) { BIB.sel.clear(); BIB.sel.add(id); BIB.ult = id; for (const d of document.querySelectorAll('.bib-clip')) d.classList.toggle('sel', BIB.sel.has(d.dataset.id)); pintarBarra(); }
  const ids = [...BIB.sel], n = ids.length;
  const p = BIB.ps.find((x) => x.id === id) || {};
  const sinAn = ids.filter((x) => { const q = BIB.ps.find((y) => y.id === x); return q && q.estado !== 'listo' && !trabajoDe(x); });
  const secs = (typeof SQ !== 'undefined' && SQ.lista) || [];
  const tit = n === 1 ? p.nombre : n + ' clips seleccionados';
  abrirMenu(donde, tit, [
    { t: 'Abrir en el editor', ico: '▶', off: n !== 1, fn: () => abrirClip(id) },
    { t: sinAn.length ? 'Analizar' : 'Volver a analizar', ico: '⚙', fn: () => (sinAn.length ? analizarIds(sinAn.map((x) => x)) : (confirm('Esos clips ya están analizados. ¿Volver a analizarlos? (se mantiene la edición)') && analizarIds(ids, true))) },
    '-',
    { t: 'Crear secuencia con ' + (n === 1 ? 'este clip' : 'estos clips'), ico: '🎞', fn: () => crearSecSel(ids) },
    { t: 'Agregar a secuencia', ico: '➕', off: !secs.length, sub: () => secs.map((s) => ({ t: s.nombre, ico: '🎞', nota: s.carpeta || '', fn: () => sumarASecuencia(s.id, ids, true) })) },
    { t: 'Mover a carpeta', ico: '📁', sub: itemsMoverA(n === 1 ? (p.carpeta || '') : null, (c) => moverA(ids, c)) },
    '-',
    { t: n === 1 ? 'Borrar de la biblioteca' : 'Borrar ' + n + ' clips', ico: '🗑', peligro: true, fn: () => borrarClips(ids) },
  ]);
}
function menuCarpeta(c, donde) {
  const cl = clipsDe(c), pend = cl.filter((p) => pendiente(p) && !trabajoDe(p.id));
  const real = c !== null && c !== '';
  const nombre = c === null ? 'Todos los clips' : c === '' ? 'Sin carpeta' : c;
  const items = [
    { t: 'Abrir', ico: '📂', fn: () => { BIB.carpeta = c; BIB.sel.clear(); if ($('#vistaInicio').hidden) abrirBiblioteca(); else pintarBiblioteca(); } },
    { t: pend.length ? 'Analizar los ' + pend.length + ' pendientes' : 'Nada para analizar', ico: '⚙', off: !pend.length, fn: () => analizarIds(pend.map((p) => p.id)) },
    { t: 'Secuencia con todos sus clips', ico: '🎞', off: !cl.length, fn: () => crearSecSel(cl.slice().sort((a, b) => a.creado - b.creado).map((p) => p.id), real ? c : '') },
  ];
  if (real) {
    items.push({ t: 'Secuencia vacía en esta carpeta', ico: '＋', fn: () => nuevaSecuencia([], c) });
    items.push('-', { t: 'Renombrar…', ico: '✎', fn: () => renombrarCarpeta(c) },
      { t: 'Borrar la carpeta', ico: '🗑', peligro: true, nota: 'los clips quedan', fn: () => borrarCarpeta(c) });
  }
  abrirMenu(donde, nombre, items);
}
function menuSec(sid, donde) {
  const s = ((typeof SQ !== 'undefined' && SQ.lista) || []).find((x) => x.id === sid);
  if (!s) return;
  abrirMenu(donde, s.nombre, [
    { t: 'Abrir', ico: '▶', fn: () => abrirSecuencia(sid) },
    { t: 'Renombrar…', ico: '✎', fn: () => renombrarSec(s) },
    { t: 'Duplicar', ico: '⧉', fn: () => duplicarSec(s) },
    { t: 'Mover a carpeta', ico: '📁', sub: itemsMoverA(s.carpeta || '', (c) => moverSec(sid, c)) },
    { t: 'Ver sus clips en la biblioteca', ico: '🔎', off: !s.clips, fn: () => verClipsDeSec(s) },
    '-',
    { t: 'Borrar la secuencia', ico: '🗑', peligro: true, nota: 'los clips quedan', fn: () => borrarSec(s) },
  ]);
}

// ------------------------------------------------------------------ acciones
async function moverA(ids, carpeta) {
  try {
    await api('/api/proyectos/mover', { method: 'POST', body: { ids, carpeta } });
    toast(ids.length + (ids.length === 1 ? ' clip movido a ' : ' clips movidos a ') + (carpeta || 'Sin carpeta'));
    BIB.sel.clear();
    await cargarBiblioteca();
  } catch (e) { toast(e.message, true); }
}
async function moverSec(sid, carpeta) {
  await api('/api/secuencias/' + sid, { method: 'PUT', body: { carpeta } });
  if (carpeta) BIB.abiertas.add(carpeta);
  guardarPref('bib.abiertas', JSON.stringify([...BIB.abiertas]));
  toast('Secuencia movida a ' + (carpeta || 'Secuencias sueltas'));
  await cargarBiblioteca();
  await cargarListaSecuencias();
}
async function sumarASecuencia(sid, ids, abrirla) {
  const s = await api('/api/secuencias/' + sid);
  const clips = s.clips.map((c) => (c.trans ? { pid: c.pid, trans: c.trans } : { pid: c.pid })).concat(ids.map((pid) => ({ pid })));
  await api('/api/secuencias/' + sid, { method: 'PUT', body: { clips } });
  BIB.sel.clear();
  toast('Sumados ' + ids.length + (ids.length === 1 ? ' clip' : ' clips') + ' a ' + s.nombre);
  if (abrirla) await abrirSecuencia(sid);
  else { await cargarListaSecuencias(); pintarBiblioteca(); }
}
async function crearSecSel(ids, carpeta) {
  const c = carpeta !== undefined ? carpeta : (BIB.carpeta || '');
  if (c) BIB.abiertas.add(c);
  BIB.sel.clear();
  await nuevaSecuencia(ids, c);
}
async function renombrarSec(s) {
  const n = (prompt('Nombre de la secuencia', s.nombre) || '').trim();
  if (!n || n === s.nombre) return;
  await api('/api/secuencias/' + s.id, { method: 'PUT', body: { nombre: n } });
  if (SQ.s && SQ.s.id === s.id) { SQ.s.nombre = n; if (typeof pintarSecuencia === 'function') pintarSecuencia(true); }
  await cargarListaSecuencias();
}
async function duplicarSec(s) {
  const o = await api('/api/secuencias/' + s.id);
  const copia = await api('/api/secuencias', { method: 'POST', body: { nombre: o.nombre + (I18N.idioma === 'en' ? ' (copy)' : ' (copia)'),
    clips: o.clips.map((c) => (c.trans ? { pid: c.pid, trans: c.trans } : { pid: c.pid })), trans: o.trans, op: o.op, carpeta: o.carpeta || '' } });
  toast('Duplicada: ' + copia.nombre);
  await cargarListaSecuencias();
}
async function borrarSec(s) {
  if (!confirm('¿Borrar esta secuencia? Los proyectos y los videos ya exportados no se borran.')) return;
  await api('/api/secuencias/' + s.id, { method: 'DELETE' });
  if (SQ.s && SQ.s.id === s.id) { SQ.s = null; if (!$('#vistaSecuencia').hidden) abrirBiblioteca(); }
  await cargarListaSecuencias();
}
function verClipsDeSec(s) {
  const pids = new Set(s.pids || []);
  BIB.carpeta = null; BIB.filtro = 'todos'; BIB.q = '';
  $('#bibBuscar').value = ''; marcarSeg('#bibFiltro', 'todos');
  BIB.sel = new Set(BIB.ps.filter((p) => pids.has(p.id)).map((p) => p.id));
  if ($('#vistaInicio').hidden) { mostrar('vistaInicio'); location.hash = ''; }
  pintarBiblioteca();
}
async function borrarClips(ids) {
  if (!confirm('¿Borrar ' + ids.length + (ids.length === 1 ? ' clip' : ' clips') + ' de la biblioteca? Se borran el análisis y la edición. ' +
    'Los videos originales quedan, salvo los que subiste desde el navegador (esos están en la carpeta entrada).')) return;
  for (const id of ids) await api('/api/proyectos/' + id, { method: 'DELETE' }).catch((er) => toast(er.message, true));
  if (S.p && ids.includes(S.p.id)) S.p = null;
  BIB.sel.clear();
  await cargarProyectos();
  await cargarBiblioteca();
}
async function renombrarCarpeta(c) {
  const n = (prompt('Nuevo nombre para «' + c + '»', c) || '').trim();
  if (!n || n === c) return;
  await api('/api/carpetas', { method: 'PUT', body: { viejo: c, nuevo: n } });
  if (BIB.carpeta === c) BIB.carpeta = n;
  if (BIB.abiertas.delete(c)) BIB.abiertas.add(n);
  await cargarBiblioteca();
  await cargarListaSecuencias();
}
async function borrarCarpeta(c) {
  if (!confirm('¿Borrar la carpeta «' + c + '»? Los clips no se borran: pasan a Sin carpeta.')) return;
  await api('/api/carpetas?nombre=' + encodeURIComponent(c), { method: 'DELETE' });
  if (BIB.carpeta === c) BIB.carpeta = null;
  await cargarBiblioteca();
  await cargarListaSecuencias();
}

// ------------------------------------------------------------------ filtros, vista y barra de selección
for (const b of document.querySelectorAll('#bibFiltro button')) {
  b.onclick = () => { marcarSeg('#bibFiltro', b.dataset.v); BIB.filtro = b.dataset.v; pintarBiblioteca(); };
}
for (const b of document.querySelectorAll('#bibTam button')) b.onclick = () => { BIB.tam = b.dataset.v; guardarPref('bib.tam', BIB.tam); pintarBiblioteca(); };
for (const b of document.querySelectorAll('#bibVista button')) b.onclick = () => { BIB.vista = b.dataset.v; guardarPref('bib.vista', BIB.vista); pintarBiblioteca(); };
$('#bibOrden').onchange = (e) => { BIB.orden = e.target.value; guardarPref('bib.orden', BIB.orden); pintarBiblioteca(); };
$('#bibBuscar').oninput = (e) => { BIB.q = e.target.value; pintarBiblioteca(); };
$('#btnSelTodo').onclick = () => {
  const vs = visibles();
  const todos = vs.length && vs.every((p) => BIB.sel.has(p.id));
  BIB.sel.clear();
  if (!todos) for (const p of vs) BIB.sel.add(p.id);
  pintarBiblioteca();
};
$('#btnAnalizarPend').onclick = () => analizarIds(visibles().filter((p) => p.estado !== 'listo' && !p.falta && !trabajoDe(p.id)).map((p) => p.id));
$('#bibDesel').onclick = () => { BIB.sel.clear(); pintarBiblioteca(); };
$('#bibAnalizar').onclick = () => {
  const ids = [...BIB.sel];
  const sin = ids.filter((id) => { const p = BIB.ps.find((x) => x.id === id); return p && p.estado !== 'listo'; });
  if (!sin.length) {
    if (confirm('Esos clips ya están analizados. ¿Volver a analizarlos? (se mantiene la edición)')) analizarIds(ids, true);
    return;
  }
  analizarIds(sin);
};
$('#bibMover').onchange = async (e) => {
  let v = e.target.value;
  e.target.value = '';
  if (!v) return;
  if (v === '__nueva__') {
    v = (prompt('Nombre de la carpeta nueva') || '').trim();
    if (!v) return;
  } else if (v === '__sin__') v = '';
  moverA([...BIB.sel], v);
};
$('#bibASec').onchange = async (e) => {
  const v = e.target.value;
  e.target.value = '';
  if (!v) return;
  sumarASecuencia(v, [...BIB.sel], true).catch((er) => toast(er.message, true));
};
$('#bibCrearSec').onclick = () => {
  // en el orden en que se ven
  const orden = visibles().map((p) => p.id).filter((id) => BIB.sel.has(id));
  crearSecSel(orden).catch((er) => toast(er.message, true));
};
$('#bibBorrar').onclick = () => borrarClips([...BIB.sel]);
$('#btnNuevaSec').onclick = () => {
  const ids = $('#vistaInicio').hidden ? [] : visibles().map((p) => p.id).filter((id) => BIB.sel.has(id));
  crearSecSel(ids).catch((e) => toast(e.message, true));
};

// ------------------------------------------------------------------ carpetas: nueva y acciones de la actual
$('#btnNuevaCarpeta').onclick = async () => {
  const n = (prompt('Nombre de la carpeta') || '').trim();
  if (!n) return;
  try {
    await api('/api/carpetas', { method: 'POST', body: { nombre: n } });
    BIB.carpeta = n;
    await cargarBiblioteca();
  } catch (e) { toast(e.message, true); }
};
$('#btnCarpetaAcc').onclick = (e) => menuCarpeta(BIB.carpeta, e.currentTarget);

// ------------------------------------------------------------------ seguimiento de los análisis
let bibListos = new Set();
setInterval(async () => {
  if ($('#vistaInicio').hidden) return;
  pintarEstados();
  // si terminó algún análisis, se recarga la lista (cambia el estado del clip)
  const corriendo = new Set((S.trabajos || []).filter((j) => j.tipo === 'analizar' && (j.estado === 'en cola' || j.estado === 'corriendo')).map((j) => j.proyecto));
  const terminaron = [...bibListos].filter((id) => !corriendo.has(id));
  bibListos = corriendo;
  if (terminaron.length) await cargarBiblioteca();
  // secuencias renderizándose: el porcentaje del árbol
  const firmaSec = (S.trabajos || []).filter((j) => j.tipo === 'secuencia' && (j.estado === 'corriendo' || j.estado === 'en cola'))
    .map((j) => j.proyecto + Math.round(100 * j.progreso)).join();
  if (firmaSec !== BIB.firmaSec) { BIB.firmaSec = firmaSec; pintarArbol(); }
}, 1000);
