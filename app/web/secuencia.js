'use strict';
/* Secuencia: varios proyectos (clips) uno detrás de otro, con cortes o transiciones, exportados como un solo video.
   Cada clip sale con su propia edición; la secuencia guarda el orden, las transiciones y las opciones de exportación. */
const SQ = { s: null, lista: [], pop: null, arr: null, guardarT: null, estadoTrab: null };
const COLOR_CLIP = ['#3ddc97', '#45c8ff', '#ffd166', '#c38dff', '#ff8fa3', '#7ee0d0', '#f5a65b', '#9fb4ff'];
const NOMBRE_T = { corte: 'Corte', fundido: 'Fundido cruzado', negro: 'Fundido a negro', blanco: 'Fundido a blanco', barrido: 'Barrido' };
const CORTO_T = { corte: 'Corte', fundido: 'Fundido', negro: 'Negro', blanco: 'Blanco', barrido: 'Barrido' };

function durTxt(t) {
  t = Math.max(0, t || 0);
  if (t >= 60) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); }
  return t.toFixed(t < 10 ? 2 : 1) + ' s';
}
function miniatura(pid, t) { return '/api/proyectos/' + pid + '/vista.jpg?ancho=320&t=' + (t || 0.3); }
function transGen() { const t = (SQ.s && SQ.s.trans) || {}; return { tipo: t.tipo || 'corte', dur: +(t.dur || 0.5) }; }
function transUnion(k) {  // k = índice del clip que entra (1..n-1)
  const c = SQ.s.clips[k];
  return c && c.trans ? { tipo: c.trans.tipo, dur: +c.trans.dur || 0.5 } : transGen();
}

// ------------------------------------------------------------------ lista (inicio y selector)
async function cargarListaSecuencias() {
  SQ.lista = await api('/api/secuencias').catch(() => []);
  const sel0 = $('#selSec');
  sel0.innerHTML = SQ.lista.map((s) => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('');
  if (SQ.s) sel0.value = SQ.s.id;
  if (typeof pintarArbol === 'function') { pintarArbol(); return; }  // biblioteca: árbol de carpetas y secuencias
  const box = $('#listaSecuencias');
  box.innerHTML = SQ.lista.length ? '' : '<p class="vacio">Todavía no armaste ninguna secuencia.</p>';
  for (const s of SQ.lista) {
    const b = document.createElement('button');
    b.innerHTML = `<span>🎞 ${esc(s.nombre)}</span><span class="sub">${s.clips} ${s.clips === 1 ? 'clip' : 'clips'}</span>`;
    b.onclick = () => abrirSecuencia(s.id).catch((e) => toast(e.message, true));
    box.appendChild(b);
  }
  const sel = $('#selSec');
  sel.innerHTML = SQ.lista.map((s) => `<option value="${s.id}">${esc(s.nombre)}</option>`).join('');
  if (SQ.s) sel.value = SQ.s.id;
}
async function nuevaSecuencia(clips, carpeta) {
  const s = await api('/api/secuencias', { method: 'POST', body: { clips: (clips || []).map((pid) => ({ pid })), carpeta: carpeta || '' } });
  await cargarListaSecuencias();
  await abrirSecuencia(s.id);
  if (!s.clips.length) abrirAgregar();
}
async function abrirSecuencia(id) {
  const s = await api('/api/secuencias/' + id);
  SQ.s = s;
  try { localStorage.setItem('secUltima', id); } catch (e) { /* nada */ }
  location.hash = 'sec:' + id;
  if (typeof video !== 'undefined') video.pause();
  if (typeof detener === 'function') detener();
  mostrar('vistaSecuencia');
  $('#selSec').value = id;
  if (!$('#secFormato').options.length) $('#secFormato').innerHTML = $('#selFormato').innerHTML;
  ponerOpciones(s.op || {});
  pintarSecuencia(true);
}

// ------------------------------------------------------------------ dibujo
function pintarSecuencia(todo) {
  const s = SQ.s;
  if (!s) return;
  if (todo || document.activeElement !== $('#secNombre')) $('#secNombre').value = s.nombre;
  pintarTira();
  pintarTl();
  pintarTransGen();
  pintarTrabajoSec();
}
function pintarTira() {
  const s = SQ.s, box = $('#secTira');
  box.innerHTML = '';
  s.clips.forEach((c, i) => {
    if (i > 0) {
      const t = transUnion(i), u = (s.uniones || [])[i - 1];
      const d = document.createElement('div');
      d.className = 'sec-union';
      const dur = u && u.tipo !== 'corte' ? u.dur : t.dur;
      d.innerHTML = `<button class="${c.trans ? 'propia' : ''}" data-union="${i}" title="Transición entre ${i} y ${i + 1}: ${NOMBRE_T[t.tipo]}${c.trans ? ' (propia)' : ' (general)'}">` +
        `<i class="ct-ico ct-${t.tipo}"><b></b></i>${CORTO_T[t.tipo]}${t.tipo !== 'corte' ? '<br>' + dur.toFixed(2).replace(/0$/, '') + ' s' : ''}</button>`;
      box.appendChild(d);
    }
    const k = document.createElement('div');
    k.className = 'sec-clip' + (c.falta ? ' falta' : '');
    k.draggable = true;
    k.dataset.i = i;
    const sinAna = !c.falta && c.estado !== 'listo';
    k.innerHTML = `<div class="sec-mini" style="${c.falta ? '' : `background-image:url('${miniatura(c.pid, c.t0)}')`}">` +
      `<span class="sec-num" style="background:${COLOR_CLIP[i % COLOR_CLIP.length]};color:#06110c">${i + 1}</span>` +
      `<span class="sec-dur">${durTxt(c.duracion)}</span></div>` +
      `<div class="sec-info"><b title="${esc(c.nombre)}">${esc(c.nombre)}</b>` +
      (c.falta ? '<span class="aviso">Se borró el proyecto</span>' : sinAna ? '<span class="aviso">Sin analizar</span>' :
        `<span class="sub mini">${esc(c.aspecto || '')} en el editor</span>`) + '</div>' +
      `<div class="sec-btns"><button data-mover="-1" title="Mover a la izquierda" ${i === 0 ? 'disabled' : ''}>◀</button>` +
      `<button data-mover="1" title="Mover a la derecha" ${i === s.clips.length - 1 ? 'disabled' : ''}>▶</button>` +
      (c.falta ? '' : sinAna ? '<button data-analizar="1">Analizar</button>' : '<button data-editar="1" title="Abrir este clip en el editor">✎ Editar</button>') +
      '<button data-quitar="1" title="Sacar de la secuencia (no borra el proyecto)">✕</button></div>';
    box.appendChild(k);
  });
  const mas = document.createElement('button');
  mas.className = 'sec-mas';
  mas.id = 'btnSecAgregar';
  mas.innerHTML = '<b>+</b>Agregar clips';
  box.appendChild(mas);
}
function pasoRegla(total, ancho) {
  const cabe = Math.max(2, Math.floor(ancho / 70));
  for (const p of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (total / p <= cabe) return p;
  return 600;
}
function inicioClips() {
  const s = SQ.s, ini = [];
  let t = 0;
  s.clips.forEach((c, i) => {
    if (i > 0) { const u = (s.uniones || [])[i - 1]; t -= u ? u.dur : 0; }
    ini.push(t);
    t += c.falta ? 0 : Math.max(0.05, c.duracion);
  });
  return ini;
}
function pintarTl() {
  const s = SQ.s, box = $('#secTl');
  const total = Math.max(0.1, s.duracion || 0);
  $('#secTotal').textContent = s.clips.length ? 'Total ' + durTxt(s.duracion) + ' · ' + s.clips.length + (s.clips.length === 1 ? ' clip' : ' clips') : '';
  const W = box.clientWidth || 600;
  const px = (t) => (100 * t / total) + '%';
  let h = '<div class="sec-regla">';
  const paso = pasoRegla(total, W);
  for (let t = 0; t <= total + 1e-6; t += paso / 2) {
    const may = Math.abs(t / paso - Math.round(t / paso)) < 1e-6;
    h += `<i class="${may ? 'may' : ''}" style="left:${px(t)}"></i>`;
    if (may && t < total - paso * 0.3) h += `<span style="left:${px(t)}">${durTxt(t).replace('.00 s', ' s').replace('.0 s', ' s')}</span>`;
  }
  h += '</div>';
  const ini = inicioClips();
  s.clips.forEach((c, i) => {
    if (c.falta) return;
    const d = Math.max(0.05, c.duracion);
    h += `<div class="sec-bloq fila${i % 2}" data-i="${i}" title="${i + 1}. ${esc(c.nombre)} · ${durTxt(d)} (de ${durTxt(ini[i])} a ${durTxt(ini[i] + d)})" ` +
      `style="left:${px(ini[i])};width:calc(${px(d)} - 1px);background:${COLOR_CLIP[i % COLOR_CLIP.length]}">${i + 1}. ${esc(c.nombre)} · ${durTxt(d)}</div>`;
    if (i > 0) {
      const u = (s.uniones || [])[i - 1];
      if (u && u.tipo !== 'corte' && u.dur > 0) h += `<div class="sec-solape" title="${NOMBRE_T[u.tipo]} ${durTxt(u.dur)}" style="left:${px(ini[i])};width:${px(u.dur)}"></div>`;
    }
  });
  if (!s.clips.length) h += '<p class="vacio" style="position:absolute;top:30px;left:10px">Agregá clips para armar la secuencia.</p>';
  box.innerHTML = h;
}
function pintarTransGen() {
  const t = transGen();
  for (const b of document.querySelectorAll('#secTransGen button')) b.classList.toggle('on', b.dataset.t === t.tipo);
  $('#secDur').value = t.dur;
  $('#secDur').disabled = t.tipo === 'corte';
  $('#secDurO').textContent = t.dur.toFixed(2) + ' s';
}

// ------------------------------------------------------------------ guardar
function guardarSec(rapido) {
  clearTimeout(SQ.guardarT);
  SQ.guardarT = setTimeout(async () => {
    const s = SQ.s;
    if (!s) return;
    try {
      const r = await api('/api/secuencias/' + s.id, { method: 'PUT', body: { nombre: s.nombre, clips: s.clips.map((c) => (c.trans ? { pid: c.pid, trans: c.trans } : { pid: c.pid })), trans: s.trans, op: leerOpciones() } });
      if (SQ.s && SQ.s.id === r.id) {
        // los datos que calcula el servidor (duraciones, uniones) sin pisar lo que se esté tocando
        SQ.s.uniones = r.uniones; SQ.s.duracion = r.duracion;
        r.clips.forEach((c, i) => { if (SQ.s.clips[i] && SQ.s.clips[i].pid === c.pid) Object.assign(SQ.s.clips[i], c, { trans: SQ.s.clips[i].trans }); });
        pintarTira(); pintarTl();
        if (SQ.pop != null) mostrarPop();
      }
      if (SQ.lista.find((x) => x.id === s.id && (x.nombre !== s.nombre || x.clips !== s.clips.length))) cargarListaSecuencias();
    } catch (e) { toast(e.message, true); }
  }, rapido ? 0 : 350);
}
function cambio() { pintarTira(); pintarTl(); guardarSec(); }

// ------------------------------------------------------------------ tarjetas: mover, quitar, editar, arrastrar
$('#secTira').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'btnSecAgregar') { abrirAgregar(); return; }
  if (b.dataset.union) { abrirPop(+b.dataset.union, b); return; }
  const card = b.closest('.sec-clip');
  if (!card) return;
  const i = +card.dataset.i, cl = SQ.s.clips;
  if (b.dataset.mover) {
    const j = i + +b.dataset.mover;
    if (j < 0 || j >= cl.length) return;
    [cl[i], cl[j]] = [cl[j], cl[i]];
    cambio();
  } else if (b.dataset.quitar) {
    cl.splice(i, 1);
    if (cl[0]) delete cl[0].trans;  // el primero no tiene unión antes
    cambio();
  } else if (b.dataset.editar) {
    try {
      await abrir(cl[i].pid);
      toast('Editando ' + cl[i].nombre + ': volvé con 🎞 Secuencia');
    } catch (er) { toast(er.message, true); }
  } else if (b.dataset.analizar) {
    try {
      await api('/api/proyectos/' + cl[i].pid + '/analizar', { method: 'POST' });
      toast('Análisis en cola');
      pollTrabajos();
    } catch (er) { toast(er.message, true); }
  }
});
$('#secTira').addEventListener('dragstart', (e) => {
  const c = e.target.closest('.sec-clip');
  if (!c) return;
  SQ.arr = +c.dataset.i;
  c.classList.add('arrastrando');
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', String(SQ.arr)); } catch (er) { /* nada */ }
});
function limpiarDestino() { for (const x of document.querySelectorAll('.sec-clip')) x.classList.remove('destino-izq', 'destino-der', 'arrastrando'); }
$('#secTira').addEventListener('dragover', (e) => {
  if (SQ.arr == null) return;
  const c = e.target.closest('.sec-clip');
  e.preventDefault();
  for (const x of document.querySelectorAll('.sec-clip')) x.classList.remove('destino-izq', 'destino-der');
  if (!c) return;
  const r = c.getBoundingClientRect();
  c.classList.add(e.clientX < r.left + r.width / 2 ? 'destino-izq' : 'destino-der');
});
$('#secTira').addEventListener('drop', (e) => {
  if (SQ.arr == null) return;
  e.preventDefault();
  const c = e.target.closest('.sec-clip');
  const de = SQ.arr;
  SQ.arr = null;
  limpiarDestino();
  if (!c) return;
  const r = c.getBoundingClientRect();
  let a = +c.dataset.i + (e.clientX < r.left + r.width / 2 ? 0 : 1);
  if (a > de) a -= 1;
  if (a === de) return;
  const cl = SQ.s.clips;
  const [x] = cl.splice(de, 1);
  cl.splice(a, 0, x);
  if (cl[0]) delete cl[0].trans;
  cambio();
});
$('#secTira').addEventListener('dragend', () => { SQ.arr = null; limpiarDestino(); });
$('#secTl').addEventListener('click', (e) => {
  const b = e.target.closest('.sec-bloq');
  if (!b) return;
  const card = document.querySelector('.sec-clip[data-i="' + b.dataset.i + '"]');
  if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }); card.animate([{ outline: '2px solid ' + COL.acento }, { outline: '2px solid transparent' }], 900); }
});

// ------------------------------------------------------------------ transición de cada unión (cuadro flotante)
function abrirPop(k, boton) {
  SQ.pop = k;
  const p = $('#secPop');
  p.hidden = false;
  mostrarPop();
  const r = boton.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  p.style.top = (r.bottom + h + 12 < innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + 'px';
}
function cerrarPop() { SQ.pop = null; $('#secPop').hidden = true; }
function mostrarPop() {
  const k = SQ.pop, c = SQ.s.clips[k];
  if (!c) { cerrarPop(); return; }
  const t = transUnion(k);
  $('#secPopUnion').textContent = 'unión ' + k + ' · ' + (SQ.s.clips[k - 1] ? SQ.s.clips[k - 1].nombre : '') + ' → ' + c.nombre;
  $('#secPopPropia').textContent = c.trans ? 'Propia de esta unión' : 'Usa la general';
  for (const b of document.querySelectorAll('#secPopGrilla button')) b.classList.toggle('on', b.dataset.t === t.tipo);
  $('#secPopDur').value = t.dur;
  $('#secPopDur').disabled = t.tipo === 'corte';
  const u = (SQ.s.uniones || [])[k - 1];
  $('#secPopDurO').textContent = t.dur.toFixed(2) + ' s' + (u && u.tipo !== 'corte' && u.dur < t.dur - 0.01 ? ' (entra ' + u.dur.toFixed(2) + ' s: el clip es corto)' : '');
  $('#secPopGeneral').disabled = !c.trans;
}
$('#secPopGrilla').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-t]');
  if (!b || SQ.pop == null) return;
  SQ.s.clips[SQ.pop].trans = { tipo: b.dataset.t, dur: transUnion(SQ.pop).dur };
  mostrarPop(); cambio();
});
$('#secPopDur').oninput = (e) => {
  if (SQ.pop == null) return;
  const t = transUnion(SQ.pop);
  SQ.s.clips[SQ.pop].trans = { tipo: t.tipo, dur: +e.target.value };
  mostrarPop(); cambio();
};
$('#secPopTodas').onclick = () => {
  if (SQ.pop == null) return;
  SQ.s.trans = transUnion(SQ.pop);
  for (const c of SQ.s.clips) delete c.trans;
  mostrarPop(); pintarTransGen(); cambio();
  toast('Misma transición en todas las uniones');
};
$('#secPopGeneral').onclick = () => { if (SQ.pop == null) return; delete SQ.s.clips[SQ.pop].trans; mostrarPop(); cambio(); };
$('#secPopCerrar').onclick = cerrarPop;
document.addEventListener('pointerdown', (e) => {
  if (SQ.pop != null && !e.target.closest('#secPop') && !e.target.closest('.sec-union')) cerrarPop();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && SQ.pop != null) cerrarPop(); });
$('#secTransGen').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-t]');
  if (!b) return;
  SQ.s.trans = { tipo: b.dataset.t, dur: transGen().dur };
  pintarTransGen(); cambio();
});
$('#secDur').oninput = (e) => { SQ.s.trans = { tipo: transGen().tipo, dur: +e.target.value }; pintarTransGen(); cambio(); };

// ------------------------------------------------------------------ agregar clips
async function abrirAgregar() {
  const ps = await api('/api/proyectos').catch(() => []);
  const box = $('#listaAgregar');
  box.innerHTML = ps.length ? '' : '<p class="vacio">No hay proyectos: abrí un video primero.</p>';
  for (const p of ps) {
    const b = document.createElement('button');
    b.innerHTML = `<div class="sec-mini" style="background-image:url('${miniatura(p.id, 0.3)}')"></div>` +
      `<span><b>${esc(p.nombre)}</b></span><span class="sub">${durTxt(p.duracion)}${p.estado !== 'listo' ? ' · sin analizar' : ''}</span>`;
    b.onclick = () => {
      SQ.s.clips.push({ pid: p.id, nombre: p.nombre, estado: p.estado, duracion: p.duracion, t0: 0.3 });
      cambio();
      toast('Sumado: ' + p.nombre);
    };
    box.appendChild(b);
  }
  $('#dlgAgregar').showModal();
}
$('#btnAgregarCerrar').onclick = () => $('#dlgAgregar').close();

// ------------------------------------------------------------------ nombre, selector, nueva, borrar
$('#secNombre').oninput = (e) => { SQ.s.nombre = e.target.value; guardarSec(); };
$('#selSec').onchange = (e) => abrirSecuencia(e.target.value).catch((er) => toast(er.message, true));
$('#btnSecNueva').onclick = () => nuevaSecuencia().catch((e) => toast(e.message, true));
$('#btnNuevaSec').onclick = () => nuevaSecuencia().catch((e) => toast(e.message, true));
$('#btnSecBorrar').onclick = async () => {
  if (!SQ.s || !confirm('¿Borrar esta secuencia? Los proyectos y los videos ya exportados no se borran.')) return;
  try {
    await api('/api/secuencias/' + SQ.s.id, { method: 'DELETE' });
    SQ.s = null;
    await cargarListaSecuencias();
    location.hash = '';
    mostrar('vistaInicio');
  } catch (e) { toast(e.message, true); }
};
$('#btnSecuencia').onclick = async () => {
  try {
    let ult = null;
    try { ult = localStorage.getItem('secUltima'); } catch (e) { /* nada */ }
    await cargarListaSecuencias();
    const hay = SQ.lista.find((s) => s.id === ult) || SQ.lista[0];
    if (hay) await abrirSecuencia(hay.id);
    else await nuevaSecuencia(S.p && S.p.estado === 'listo' ? [S.p.id] : []);
  } catch (e) { toast(e.message, true); }
};

// ------------------------------------------------------------------ exportar
for (const b of document.querySelectorAll('#secAspecto button')) {
  b.onclick = () => { marcarSeg('#secAspecto', b.dataset.v); guardarSec(); };
}
for (const id of ['#secFormato', '#secRes', '#secFps', '#secCal', '#secColor', '#secAudio', '#secRegular']) $(id).onchange = () => guardarSec();
function leerOpciones() {
  const on = document.querySelector('#secAspecto button.on');
  return {
    aspecto: on ? on.dataset.v : '9:16', res: $('#secRes').value, upscale: 'ia', arreglar: true,
    fps_salida: $('#secFps').value ? Number($('#secFps').value) : null, lenta: 1, encoder: 'auto',
    calidad: $('#secCal').value, audio: $('#secAudio').checked, formato: $('#secFormato').value || 'h264',
    color: $('#secColor').checked, regular: $('#secRegular').value,
  };
}
function ponerOpciones(op) {
  marcarSeg('#secAspecto', op.aspecto || '9:16');
  if (op.formato && [...$('#secFormato').options].some((o) => o.value === op.formato)) $('#secFormato').value = op.formato;
  $('#secRes').value = op.res || '1080';
  $('#secFps').value = op.fps_salida ? String(op.fps_salida) : '';
  $('#secCal').value = op.calidad || 'alta';
  $('#secColor').checked = op.color !== false;
  $('#secAudio').checked = op.audio !== false;
  $('#secRegular').value = op.regular === false || op.regular === 'apagado' ? 'apagado' : op.regular === 'rapido' ? 'rapido' : 'seguro';
}
$('#btnSecRender').onclick = async () => {
  const s = SQ.s;
  if (!s || !s.clips.length) { toast('Agregá clips a la secuencia', true); return; }
  try {
    clearTimeout(SQ.guardarT);
    await api('/api/secuencias/' + s.id, { method: 'PUT', body: { nombre: s.nombre, clips: s.clips.map((c) => (c.trans ? { pid: c.pid, trans: c.trans } : { pid: c.pid })), trans: s.trans } });
    const j = await api('/api/secuencias/' + s.id + '/render', { method: 'POST', body: leerOpciones() });
    s.trabajo = j;
    toast('Secuencia en cola');
    pollTrabajos();
    pintarTrabajoSec();
  } catch (e) { toast(e.message, true); }
};

// ------------------------------------------------------------------ progreso y resultado
function trabajoSec() {
  if (!SQ.s) return null;
  const j = (S.trabajos || []).find((x) => x.proyecto === 'sec:' + SQ.s.id);
  return j || SQ.s.trabajo || null;
}
function pintarTrabajoSec() {
  const box = $('#secTrab'), j = trabajoSec();
  const activo = j && (j.estado === 'corriendo' || j.estado === 'en cola');
  $('#btnSecRender').disabled = !!activo;
  if (!j || j.estado === 'listo' || j.estado === 'cancelado') box.innerHTML = '';
  else {
    const corre = j.estado === 'corriendo';
    box.innerHTML = `<div class="trab${j.estado === 'error' ? ' error' : ''}"><div class="fila"><b>Secuencia</b><span class="sub">${j.pausado && corre ? 'en pausa' : j.estado}</span>` +
      '<span class="acciones">' + (corre ? `<button class="chico" data-pausa="${j.id}" data-v="${j.pausado ? 0 : 1}">${j.pausado ? '▶ Seguir' : '⏸ Pausar'}</button>` : '') +
      (activo ? `<button class="chico" data-cancel="${j.id}">Cancelar</button>` : '') + '</span></div>' +
      (activo ? `<div class="prog-barra"><i style="width:${(100 * j.progreso).toFixed(1)}%"></i></div>` : '') +
      `<div class="sub">${esc(j.texto || '')}</div></div>`;
  }
  const r = j && j.estado === 'listo' && j.resultado;
  $('#secResultado').hidden = !r;
  if (r) {
    const url = '/salidas/' + encodeURIComponent(r.nombre);
    if ($('#secVideo').dataset.n !== r.nombre) { $('#secVideo').dataset.n = r.nombre; $('#secVideo').src = url; }
    $('#secLink').href = url;
    $('#secLink').textContent = r.nombre;
    $('#secMostrar').dataset.n = r.nombre;
    $('#secResInfo').textContent = `${r.tam[0]}x${r.tam[1]} · ${r.fps.toFixed(2)} fps · ${durTxt(r.duracion)} · ${r.formato}`;
  }
  const est = j ? j.id + j.estado : null;
  if (est !== SQ.estadoTrab) {
    if (SQ.estadoTrab && j && j.estado === 'listo') cargarSalidas();
    SQ.estadoTrab = est;
  }
}
$('#secTrab').addEventListener('click', (e) => {
  const c = e.target.dataset.cancel, pz = e.target.dataset.pausa;
  if (c) api('/api/trabajos/' + c + '/cancelar', { method: 'POST' }).then(pollTrabajos);
  if (pz) api('/api/trabajos/' + pz + '/pausa', { method: 'POST', body: { pausado: e.target.dataset.v === '1' } }).then(pollTrabajos);
});
$('#secMostrar').onclick = (e) => api('/api/salidas/' + encodeURIComponent(e.target.dataset.n) + '/mostrar', { method: 'POST' }).catch((er) => toast(er.message, true));
// los trabajos los consulta app.js; acá solo se refleja lo de esta secuencia
setInterval(() => { if (SQ.s && !$('#vistaSecuencia').hidden) pintarTrabajoSec(); }, 700);
addEventListener('resize', () => { if (SQ.s && !$('#vistaSecuencia').hidden) pintarTl(); });
cargarListaSecuencias();
