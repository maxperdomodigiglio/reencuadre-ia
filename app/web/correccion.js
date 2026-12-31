'use strict';
/* Vista de corrección: giroscopio (estabilización), lente, relación de aspecto y aberración, antes de analizar. */
const K = { estado: null, guardarT: null, prevT: null, antes: false, buscarT: null, guardando: null };

const DESL_CORR = [
  ['#rngSuave', '#oSuave', ['estab', 'suavizado'], (v) => v.toFixed(2) + ' s'],
  ['#rngAmort', '#oAmort', ['estab', 'amortiguar'], (v) => Math.round(v * 100) + '%'],
  ['#rngHor', '#oHor', ['estab', 'horizonte'], (v) => Math.round(v * 100) + '%'],
  ['#rngRollo', '#oRollo', ['estab', 'rollo'], (v) => v.toFixed(1) + '°'],
  ['#rngZmax', '#oZmax', ['estab', 'zoom_max'], (v) => v.toFixed(2) + 'x'],
  ['#rngZsuave', '#oZsuave', ['estab', 'zoom_suave'], (v) => v.toFixed(1) + ' s'],
  ['#rngFov', '#oFov', ['lente', 'fov'], (v) => Math.round(v) + '°'],
  ['#rngInt', '#oInt', ['lente', 'intensidad'], (v) => Math.round(v * 100) + '%'],
  ['#rngZl', '#oZl', ['lente', 'zoom'], (v) => v.toFixed(2) + 'x'],
  ['#rngEst', '#oEst', ['estirar', 'intensidad'], (v) => Math.round(v * 100) + '%'],
  ['#rngCaR', '#oCaR', ['ca', 'r'], (v) => (v > 0 ? '+' : '') + v.toFixed(2) + '%'],
  ['#rngCaB', '#oCaB', ['ca', 'b'], (v) => (v > 0 ? '+' : '') + v.toFixed(2) + '%'],
  ['#rngVin', '#oVin', ['vineta'], (v) => Math.round(v * 100) + '%'],
];

function cget(ruta) { let o = K.estado.correccion; for (const k of ruta) o = o == null ? undefined : o[k]; return o; }
function cset(ruta, v) { let o = K.estado.correccion; for (const k of ruta.slice(0, -1)) o = o[k]; o[ruta[ruta.length - 1]] = v; }

async function mostrarCorreccion() {
  mostrar('vistaCorreccion');
  // suelta la vista previa del editor: en Windows, mientras está abierta no se puede reemplazar al volver a analizar
  if (video.getAttribute('src')) { video.pause(); video.removeAttribute('src'); video.load(); }
  const p = S.p;
  $('#corrNombre').textContent = p.nombre;
  $('#corrInfo').textContent = descripcionVideo(p.info);
  const rt = $('#rngT');
  rt.max = Math.max(0.1, p.info.duracion - 0.05).toFixed(2);
  if (+rt.value <= 0 || +rt.value > +rt.max) rt.value = Math.min(+rt.max, Math.max(0, p.info.duracion * 0.3)).toFixed(2);
  $('#lblT').textContent = fmt(+rt.value);
  $('#btnVolverEditor').hidden = p.estado !== 'listo';
  $('#btnAnalizar').textContent = p.estado === 'listo' ? 'Volver a analizar con esta corrección' : 'Analizar video';
  await cargarCorreccion(true);
  renderTrabajos();
}

async function cargarCorreccion(conGrafico) {
  try { K.estado = await api('/api/proyectos/' + S.p.id + '/correccion'); } catch (e) { toast(e.message, true); return; }
  pintarCorreccion();
  actualizarPrevia();
  if (conGrafico) cargarGrafico();
}

function pintarCorreccion() {
  const E = K.estado, c = E.correccion, g = E.giro, i = E.info;
  // giroscopio
  if (g) {
    const donde = g.interno ? 'dentro del video' : 'archivo ' + g.archivo;
    const cuat = g.fuente === 'cuaterniones';
    $('#giroEstado').innerHTML = `<span class="estado-ok">${cuat ? 'Orientación de la cámara encontrada (cuaterniones)' : 'Giroscopio encontrado'}</span> (${esc(donde)}) · ` +
      `${esc([g.camara, g.modelo].filter(Boolean).join(' '))} · ${Math.round(g.tasa)} Hz · ${g.duracion.toFixed(1)} s · ` +
      (cuat ? 'con la vertical de la cámara (horizonte real)' : g.accl ? 'con acelerómetro (horizonte real)' : 'sin acelerómetro: el horizonte se nivela respecto del promedio') +
      (E.ajustes_camara && E.ajustes_camara.eis ? `<br><span class="estado-mal">La cámara ya estabilizó este video (${esc(E.ajustes_camara.eis_modo || 'estabilización de la cámara')}).</span> Por eso la estabilización con el giroscopio viene apagada: sobre un video ya estabilizado, el giroscopio lo movería de más. Activala solo si grabaste sin la estabilización de la cámara.` : '') +
      (E.ajustes_camara && E.ajustes_camara.lente_modo ? `<br>Modo del lente anotado por la cámara: <b>${esc(E.ajustes_camara.lente_modo)}</b>.` : '');
  } else {
    $('#giroEstado').innerHTML = '<span class="estado-mal">Este video no trae giroscopio.</span> Si tenés el blackbox o el archivo del giroscopio, subilo.';
  }
  $('#btnQuitarGiro').hidden = !(g && !g.interno);
  $('#boxEstab').hidden = !g;
  $('#chkEstab').checked = !!c.estab.activo;
  $('#deslEstab').style.opacity = c.estab.activo ? 1 : 0.5;
  const sc = E.giro_sinc;
  $('#lblSinc').innerHTML = sc ? `Sincronizado: desfase ${(sc.offset * 1000).toFixed(1)} ms${Math.abs(sc.deriva) > 1e-6 ? ' · deriva ' + (sc.deriva * 1e6).toFixed(0) + ' ppm' : ''} · ` +
    `<span class="${sc.calidad === 'mala' ? 'estado-mal' : 'estado-ok'}">calidad ${sc.calidad}</span> (${Math.round(sc.r2 * 100)}%)` :
    'Sin sincronizar (se hace solo al analizar)';
  $('#selZoom').value = c.estab.zoom || 'recuadro';
  $('#inpLectura').value = c.estab.lectura_ms == null ? '' : c.estab.lectura_ms;
  $('#inpLectura').placeholder = E.lente && E.lente.lectura_ms ? 'del perfil: ' + E.lente.lectura_ms.toFixed(1) : 'sin dato (0 = no corrige)';
  // lente
  const sel = $('#selFuenteLente');
  sel.querySelector('option[value=video]').disabled = !E.lente_video;
  sel.querySelector('option[value=video]').textContent = E.lente_video ? 'El que trae el video' : 'El que trae el video (este no trae)';
  sel.value = c.lente.fuente;
  $('#boxBase').hidden = c.lente.fuente !== 'base';
  $('#boxGenerico').hidden = c.lente.fuente !== 'generico';
  $('#selGenerico').value = c.lente.generico || 'equidistante';
  $('#chkAjustar').checked = c.lente.ajustar !== false;
  const L = E.lente;
  $('#lenteInfo').textContent = L ? `${L.nombre}${L.oficial ? ' (oficial)' : ''} · campo de visión ${L.fov_h}°${L.lectura_ms ? ' · lectura ' + L.lectura_ms.toFixed(1) + ' ms' : ''}` :
    'Sin perfil: el lente no se corrige.';
  $('#deslLente').style.opacity = L ? 1 : 0.5;
  if (c.lente.fuente === 'base' && !$('#listaLentes').childElementCount) buscarLentes();
  // aspecto
  const asp = i.ancho / i.alto;
  const puede = asp < 16 / 9 - 0.02;
  $('#chkEstirar').disabled = !puede;
  $('#chkEstirar').checked = puede && !!c.estirar.activo;
  $('#lblAspecto').textContent = puede ? `El video es ${i.ancho}x${i.alto} (${asp.toFixed(2)}:1). Estirado queda en 16:9; con 100 % el centro conserva las proporciones y se estiran los bordes.` :
    'El video ya es 16:9 o más ancho.';
  for (const [rid, oid, ruta, f] of DESL_CORR) {
    const v = Number(cget(ruta) ?? 0);
    $(rid).value = v;
    $(oid).textContent = f(v);
  }
  $('#avisoReanalizar').hidden = !E.cambiada;
}

function guardarCorreccion(ya) {
  clearTimeout(K.guardarT);
  const hacer = async () => {
    try {
      K.estado = await api('/api/proyectos/' + S.p.id + '/correccion', { method: 'PUT', body: K.estado.correccion });
      pintarCorreccion();
      actualizarPrevia();
      cargarGrafico();
    } catch (e) { toast('No se pudo guardar: ' + e.message, true); }
  };
  if (ya) return hacer();
  K.guardarT = setTimeout(hacer, 300);
  return null;
}

function actualizarPrevia() {
  clearTimeout(K.prevT);
  K.prevT = setTimeout(() => {
    const img = $('#imgPrev');
    const w = Math.min(1280, Math.round(($('#cajaPrev').clientWidth || 800) * (window.devicePixelRatio || 1)));
    $('#prevCargando').hidden = false;
    img.onload = img.onerror = () => { $('#prevCargando').hidden = true; };
    img.src = `/api/proyectos/${S.p.id}/vista.jpg?t=${(+$('#rngT').value).toFixed(3)}&antes=${K.antes ? 1 : 0}&ancho=${w}&n=${Date.now()}`;
  }, 140);
}

async function cargarGrafico() {
  const caja = $('#cajaGraf');
  let r;
  try { r = await api('/api/proyectos/' + S.p.id + '/estab'); } catch (e) { caja.hidden = true; return; }
  if (!r.listo || !r.datos) { caja.hidden = true; return; }
  caja.hidden = false;
  const cv = $('#grafEstab');
  ajustarCanvas(cv);
  const c = cv.getContext('2d'), w = cv.width, h = cv.height, dpr = window.devicePixelRatio || 1;
  c.clearRect(0, 0, w, h);
  const d = r.datos;
  const nReal = Math.ceil((S.p.info.cuadros || d.corr.length * d.paso) / d.paso);
  d.corr = d.corr.slice(0, nReal); d.zoom = d.zoom.slice(0, nReal);
  const n = d.corr.length;
  let m = 0.5;
  for (const a of d.corr) for (const v of a) m = Math.max(m, Math.abs(v));
  const X = (i) => (i / Math.max(1, n - 1)) * w, Y = (v) => h / 2 - (v / m) * (h / 2 - 6 * dpr);
  c.strokeStyle = COL.linea(0.12); c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke();
  const cols = COL.claro ? ['#d64545', '#0b8fc9', '#a87600'] : ['#ff8a8a', '#7fd1ff', '#ffd166'];
  for (let k = 0; k < 3; k++) {
    c.strokeStyle = cols[k]; c.lineWidth = 1.3 * dpr; c.beginPath();
    d.corr.forEach((a, i) => { if (i) c.lineTo(X(i), Y(a[k])); else c.moveTo(X(i), Y(a[k])); });
    c.stroke();
  }
  const zm = Math.max(1.05, d.zoom_max);
  c.strokeStyle = COL.acentoTxt; c.setLineDash([4 * dpr, 3 * dpr]); c.lineWidth = 1.2 * dpr; c.beginPath();
  d.zoom.forEach((z, i) => { const y = h - 4 * dpr - ((z - 1) / (zm - 1 + 1e-6)) * (h * 0.35); if (i) c.lineTo(X(i), y); else c.moveTo(X(i), y); });
  c.stroke(); c.setLineDash([]);
  c.fillStyle = COL.sub; c.font = 11 * dpr + 'px system-ui';
  c.fillText('±' + m.toFixed(1) + '°', 6 * dpr, 13 * dpr);
  c.fillText(T('zoom hasta ' + d.zoom_max.toFixed(2) + 'x'), w - 110 * dpr, h - 8 * dpr);
  // marca del tiempo de la vista previa
  const t = +$('#rngT').value;
  c.fillStyle = COL.txt; c.fillRect((t / Math.max(0.01, S.p.info.duracion)) * w - dpr, 0, 2 * dpr, h);
}

async function buscarLentes() {
  const q = $('#inpBuscarLente').value.trim();
  const i = K.estado.info;
  const l = await api(`/api/lentes?q=${encodeURIComponent(q)}&ancho=${i.ancho}&alto=${i.alto}`).catch(() => []);
  const box = $('#listaLentes');
  box.innerHTML = l.length ? '' : '<p class="vacio">No encontré perfiles con esa búsqueda.</p>';
  const actual = K.estado.correccion.lente.base_id;
  for (const x of l) {
    const b = document.createElement('button');
    b.className = x.id === actual ? 'on' : '';
    b.innerHTML = `${esc(x.marca)} ${esc(x.modelo)} ${esc(x.lente)}${x.ajuste ? ' · ' + esc(x.ajuste) : ''} · ${x.ancho}x${x.alto}${x.oficial ? ' <span class="of">oficial</span>' : ''}`;
    b.onclick = () => { cset(['lente', 'base_id'], x.id); for (const o of box.children) o.classList.remove('on'); b.classList.add('on'); guardarCorreccion(); };
    box.appendChild(b);
  }
}

// ---------------------------------------------------------------- eventos
for (const [rid, oid, ruta, f] of DESL_CORR) {
  $(rid).addEventListener('input', () => { const v = Number($(rid).value); $(oid).textContent = f(v); cset(ruta, v); guardarCorreccion(); });
}
$('#chkEstab').onchange = (e) => { cset(['estab', 'activo'], e.target.checked); guardarCorreccion(); };
$('#selZoom').onchange = (e) => { cset(['estab', 'zoom'], e.target.value); guardarCorreccion(); };
$('#inpLectura').onchange = (e) => { const v = e.target.value.trim(); cset(['estab', 'lectura_ms'], v === '' ? null : Number(v)); guardarCorreccion(); };
$('#selFuenteLente').onchange = (e) => {
  cset(['lente', 'fuente'], e.target.value);
  if (e.target.value !== 'ninguna' && !Number(cget(['lente', 'intensidad']))) cset(['lente', 'intensidad'], 1.0);
  $('#boxBase').hidden = e.target.value !== 'base';
  if (e.target.value === 'base') {
    const g = K.estado.giro;
    if (!$('#inpBuscarLente').value && g && g.modelo) $('#inpBuscarLente').value = g.modelo;
    buscarLentes();
  }
  guardarCorreccion();
};
$('#selGenerico').onchange = (e) => { cset(['lente', 'generico'], e.target.value); guardarCorreccion(); };
$('#chkAjustar').onchange = (e) => { cset(['lente', 'ajustar'], e.target.checked); guardarCorreccion(); };
$('#chkEstirar').onchange = (e) => { cset(['estirar', 'activo'], e.target.checked); guardarCorreccion(); };
$('#inpBuscarLente').addEventListener('input', () => { clearTimeout(K.buscarT); K.buscarT = setTimeout(buscarLentes, 250); });
for (const b of document.querySelectorAll('#segPrev button')) {
  b.onclick = () => { K.antes = b.dataset.v === '1'; marcarSeg('#segPrev', b.dataset.v); actualizarPrevia(); };
}
$('#rngT').addEventListener('input', () => { $('#lblT').textContent = fmt(+$('#rngT').value); actualizarPrevia(); cargarGraficoMarca(); });
let marcaT = null;
function cargarGraficoMarca() { clearTimeout(marcaT); marcaT = setTimeout(cargarGrafico, 300); }

$('#inpGiro').onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const fd = new FormData();
  fd.append('archivo', f);
  $('#giroEstado').textContent = 'Leyendo ' + f.name + '…';
  const xhr = new XMLHttpRequest();
  xhr.onload = () => {
    e.target.value = '';
    if (xhr.status !== 200) { let m = xhr.statusText; try { m = JSON.parse(xhr.responseText).detail; } catch (er) { /* */ } toast(m, true); pintarCorreccion(); return; }
    K.estado = JSON.parse(xhr.responseText);
    pintarCorreccion(); actualizarPrevia(); cargarGrafico();
    toast('Giroscopio cargado: tocá Sincronizar (o analizá directamente)');
  };
  xhr.onerror = () => toast('Falló la subida', true);
  xhr.open('POST', '/api/proyectos/' + S.p.id + '/giro');
  xhr.send(fd);
};
$('#btnQuitarGiro').onclick = async () => {
  try { K.estado = await api('/api/proyectos/' + S.p.id + '/giro', { method: 'DELETE' }); pintarCorreccion(); actualizarPrevia(); cargarGrafico(); } catch (e) { toast(e.message, true); }
};
$('#btnSincronizar').onclick = async () => {
  try { await guardarCorreccion(true); await api('/api/proyectos/' + S.p.id + '/sincronizar', { method: 'POST' }); pollTrabajos(); toast('Sincronizando: midiendo el movimiento del video…'); } catch (e) { toast(e.message, true); }
};
$('#btnCaAuto').onclick = async () => {
  try {
    toast('Midiendo la aberración…');
    const r = await api('/api/proyectos/' + S.p.id + '/ca_auto', { method: 'POST', body: { t: +$('#rngT').value } });
    cset(['ca', 'r'], r.r); cset(['ca', 'b'], r.b);
    pintarCorreccion(); guardarCorreccion();
    toast(`Aberración: rojo ${r.r.toFixed(2)} %, azul ${r.b.toFixed(2)} %`);
  } catch (e) { toast(e.message, true); }
};
$('#btnAnalizar').onclick = async () => {
  try {
    await guardarCorreccion(true);
    await api('/api/proyectos/' + S.p.id + '/analizar', { method: 'POST' });
    pollTrabajos();
  } catch (e) { toast(e.message, true); }
};
$('#btnVolverEditor').onclick = () => abrir(S.p.id).catch((e) => toast(e.message, true));
window.addEventListener('resize', () => { if (!$('#vistaCorreccion').hidden) cargarGraficoMarca(); });
document.addEventListener('idioma', () => { if (S.p && !$('#vistaCorreccion').hidden) cargarGrafico(); });
