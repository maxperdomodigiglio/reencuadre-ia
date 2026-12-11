'use strict';
/* Biblioteca de clips (pantalla de inicio): agregar varios videos a la vez (subiéndolos, desde la carpeta entrada o
   con la ruta de un archivo o de una carpeta), ordenarlos en carpetas, analizarlos en tanda y mandarlos a una
   secuencia. Un toque abre el clip; con el círculo (o con algo ya seleccionado) se seleccionan varios. */
const BIB = { ps: [], carpetas: [], carpeta: null, filtro: 'todos', q: '', sel: new Set(), ult: null, entrada: [],
  subidas: [], estados: '' };

function autoAnalizar() { return $('#chkAutoAnalizar').checked; }
try { const v = localStorage.getItem('autoAnalizar'); if (v !== null) $('#chkAutoAnalizar').checked = v === '1'; } catch (e) { /* nada */ }
$('#chkAutoAnalizar').onchange = (e) => { try { localStorage.setItem('autoAnalizar', e.target.checked ? '1' : '0'); } catch (er) { /* nada */ } };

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
  return BIB.ps.filter((p) => (BIB.carpeta === null || (p.carpeta || '') === BIB.carpeta) &&
    (BIB.filtro === 'todos' || (BIB.filtro === 'listos' ? p.estado === 'listo' : p.estado !== 'listo')) &&
    (!q || p.nombre.toLowerCase().includes(q)));
}
function pintarCarpetas() {
  const cuenta = (c) => BIB.ps.filter((p) => (p.carpeta || '') === c).length;
  const sin = cuenta('');
  let h = `<button data-c="*" class="${BIB.carpeta === null ? 'on' : ''}">📚 Todos los clips <span>${BIB.ps.length}</span></button>`;
  if (BIB.carpetas.length && sin) h += `<button data-c="" class="${BIB.carpeta === '' ? 'on' : ''}">📄 Sin carpeta <span>${sin}</span></button>`;
  for (const c of BIB.carpetas) {
    h += `<button data-c="${esc(c)}" class="${BIB.carpeta === c ? 'on' : ''}">📁 ${esc(c)} <span>${cuenta(c)}</span></button>`;
  }
  $('#bibCarpetas').innerHTML = h;
}
function pintarBiblioteca() {
  pintarCarpetas();
  $('#bibTitulo').textContent = BIB.carpeta === null ? 'Todos los clips' : BIB.carpeta === '' ? 'Sin carpeta' : BIB.carpeta;
  $('#btnCarpetaAcc').hidden = !BIB.carpeta;
  const vs = visibles();
  $('#bibCuenta').textContent = vs.length + (vs.length === 1 ? ' clip' : ' clips');
  const g = $('#bibGrilla');
  g.innerHTML = '';
  for (const p of vs) {
    const d = document.createElement('div');
    d.className = 'bib-clip' + (BIB.sel.has(p.id) ? ' sel' : '');
    d.dataset.id = p.id;
    d.draggable = true;
    const det = [p.ancho && p.alto ? p.ancho + 'x' + p.alto : '', p.fps ? (+p.fps).toFixed(p.fps % 1 ? 2 : 0) + ' fps' : '']
      .filter(Boolean).join(' · ') + (p.giro ? ' · 🧭' : '');
    d.innerHTML = `<div class="bib-mini"><img loading="lazy" alt="" src="/api/proyectos/${p.id}/portada.jpg?v=${Math.round(p.creado)}">` +
      '<button class="bib-chk" title="Seleccionar" aria-label="Seleccionar">✓</button>' +
      `<span class="bib-dur">${durClip(p.duracion)}</span><span class="bib-est"></span><i class="bib-prog"></i></div>` +
      `<div class="bib-info"><b title="${esc(p.nombre)}">${esc(p.nombre)}</b><span class="sub mini">${det}` +
      (BIB.carpeta === null && p.carpeta ? ' · 📁 ' + esc(p.carpeta) : '') + '</span></div>';
    g.appendChild(d);
  }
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
  $('#bibASec').innerHTML = '<option value="">🎞 A secuencia…</option><option value="__nueva__">+ Secuencia nueva</option>' +
    secs.map((s) => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('');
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

// ------------------------------------------------------------------ grilla: abrir, seleccionar, arrastrar a carpeta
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
$('#bibGrilla').addEventListener('click', (e) => {
  const d = e.target.closest('.bib-clip');
  if (!d) return;
  const id = d.dataset.id;
  if (e.target.closest('.bib-chk') || BIB.sel.size || e.shiftKey || e.ctrlKey || e.metaKey) { alternar(id, e.shiftKey); return; }
  const p = BIB.ps.find((x) => x.id === id);
  if (p && p.falta) { toast('No encuentro el video original de este clip (¿se movió o se borró?)', true); return; }
  abrir(id).catch((er) => toast(er.message, true));
});
$('#bibGrilla').addEventListener('dragstart', (e) => {
  const d = e.target.closest('.bib-clip');
  if (!d) return;
  if (!BIB.sel.has(d.dataset.id)) { BIB.sel.clear(); alternar(d.dataset.id); }
  e.dataTransfer.setData('text/x-clips', [...BIB.sel].join(','));
  e.dataTransfer.effectAllowed = 'move';
});
$('#bibCarpetas').addEventListener('dragover', (e) => {
  const b = e.target.closest('button[data-c]');
  if (!b || b.dataset.c === '*' || ![...e.dataTransfer.types].includes('text/x-clips')) return;
  e.preventDefault();
  for (const x of document.querySelectorAll('#bibCarpetas button')) x.classList.toggle('destino', x === b);
});
$('#bibCarpetas').addEventListener('dragleave', () => { for (const x of document.querySelectorAll('#bibCarpetas button')) x.classList.remove('destino'); });
$('#bibCarpetas').addEventListener('drop', (e) => {
  const b = e.target.closest('button[data-c]');
  const ids = (e.dataTransfer.getData('text/x-clips') || '').split(',').filter(Boolean);
  for (const x of document.querySelectorAll('#bibCarpetas button')) x.classList.remove('destino');
  if (!b || b.dataset.c === '*' || !ids.length) return;
  e.preventDefault();
  moverA(ids, b.dataset.c);
});
$('#bibCarpetas').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-c]');
  if (!b) return;
  BIB.carpeta = b.dataset.c === '*' ? null : b.dataset.c;
  BIB.sel.clear();
  pintarBiblioteca();
});
async function moverA(ids, carpeta) {
  try {
    await api('/api/proyectos/mover', { method: 'POST', body: { ids, carpeta } });
    toast(ids.length + (ids.length === 1 ? ' clip movido a ' : ' clips movidos a ') + (carpeta || 'Sin carpeta'));
    BIB.sel.clear();
    await cargarBiblioteca();
  } catch (e) { toast(e.message, true); }
}

// ------------------------------------------------------------------ filtros y barra de selección
for (const b of document.querySelectorAll('#bibFiltro button')) {
  b.onclick = () => { marcarSeg('#bibFiltro', b.dataset.v); BIB.filtro = b.dataset.v; pintarBiblioteca(); };
}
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
  const ids = [...BIB.sel];
  try {
    if (v === '__nueva__') { BIB.sel.clear(); await nuevaSecuencia(ids); return; }
    const s = await api('/api/secuencias/' + v);
    const clips = s.clips.map((c) => (c.trans ? { pid: c.pid, trans: c.trans } : { pid: c.pid })).concat(ids.map((pid) => ({ pid })));
    await api('/api/secuencias/' + v, { method: 'PUT', body: { clips } });
    BIB.sel.clear();
    await abrirSecuencia(v);
    toast('Sumados ' + ids.length + (ids.length === 1 ? ' clip' : ' clips') + ' a ' + s.nombre);
  } catch (er) { toast(er.message, true); }
};
$('#bibBorrar').onclick = async () => {
  const ids = [...BIB.sel];
  if (!confirm('¿Borrar ' + ids.length + (ids.length === 1 ? ' clip' : ' clips') + ' de la biblioteca? Se borran el análisis y la edición. ' +
    'Los videos originales quedan, salvo los que subiste desde el navegador (esos están en la carpeta entrada).')) return;
  for (const id of ids) await api('/api/proyectos/' + id, { method: 'DELETE' }).catch((er) => toast(er.message, true));
  if (S.p && ids.includes(S.p.id)) S.p = null;
  BIB.sel.clear();
  await cargarProyectos();
  await cargarBiblioteca();
};

// ------------------------------------------------------------------ carpetas: nueva, renombrar, borrar
$('#btnNuevaCarpeta').onclick = async () => {
  const n = (prompt('Nombre de la carpeta') || '').trim();
  if (!n) return;
  try {
    await api('/api/carpetas', { method: 'POST', body: { nombre: n } });
    BIB.carpeta = n;
    await cargarBiblioteca();
  } catch (e) { toast(e.message, true); }
};
$('#btnCarpetaAcc').onclick = async () => {
  const c = BIB.carpeta;
  if (!c) return;
  const n = prompt('Nuevo nombre para «' + c + '» (dejalo vacío y aceptá para borrar la carpeta; los clips quedan en Sin carpeta)', c);
  if (n === null) return;
  try {
    if (!n.trim()) {
      if (!confirm('¿Borrar la carpeta «' + c + '»? Los clips no se borran: pasan a Sin carpeta.')) return;
      await api('/api/carpetas?nombre=' + encodeURIComponent(c), { method: 'DELETE' });
      BIB.carpeta = null;
    } else if (n.trim() !== c) {
      await api('/api/carpetas', { method: 'PUT', body: { viejo: c, nuevo: n.trim() } });
      BIB.carpeta = n.trim();
    }
    await cargarBiblioteca();
  } catch (e) { toast(e.message, true); }
};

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
}, 1000);
