'use strict';
/* Sugerencias para el montaje (FPV y tomas de acción): cámara lenta en los momentos de acción y recorte del tiempo
   quieto del principio y del final. Las mide el servidor con el giroscopio sincronizado o, si no hay, con el
   movimiento de la imagen (/api/proyectos/{id}/sugerencias). Acá se muestran, se eligen y se aplican al montaje y a la
   curva de velocidad. Todo se deshace con Ctrl+Z. */
const SG = { datos: null, pid: null, cuadros: 0 };
const RAMPA_SUG = 0.25;  // segundos de rampa entre la velocidad normal y la cámara lenta

function hmsSug(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1).replace('.', I18N.idioma === 'en' ? '.' : ',');
}

// ---------------------------------------------------------------- panel
async function abrirSugerencias() {
  const panel = $('#panelSug');
  if (!panel.hidden) { cerrarSugerencias(); return; }
  if (!S.p || !S.ana) return;
  panel.hidden = false;
  $('#btnSugerir').classList.add('on');
  $('#psAplicar').disabled = true;
  $('#psLista').innerHTML = '<p class="sub mini ps-espera">Midiendo el movimiento del clip…</p>';
  $('#psFuente').textContent = '';
  dibujarCurvaSug();
  try {
    if (SG.pid !== S.p.id || SG.cuadros !== S.ana.cuadros || !SG.datos) {
      const d = await api('/api/proyectos/' + S.p.id + '/sugerencias');
      SG.datos = d; SG.pid = S.p.id; SG.cuadros = S.ana.cuadros;
    }
    if (!$('#panelSug').hidden) pintarSugerencias();
  } catch (e) {
    $('#psLista').innerHTML = '';
    const p = document.createElement('p');
    p.className = 'sub mini';
    p.textContent = e.message;
    $('#psLista').appendChild(p);
  }
}
function cerrarSugerencias() {
  $('#panelSug').hidden = true;
  $('#btnSugerir').classList.remove('on');
}

function filaSug(clave, titulo, detalle, extra) {
  return `<label class="ps-fila"><input type="checkbox" data-s="${clave}" checked>` +
    `<span class="ps-txt"><span>${titulo}</span> <span class="sub mini ps-det" translate="no">${detalle}</span>${extra || ''}</span></label>`;
}
function pintarSugerencias() {
  const d = SG.datos, fps = d.fps;
  $('#psFuente').textContent = d.fuente === 'giroscopio' ? 'según el giroscopio' : 'según el movimiento de la imagen';
  let h = '';
  if (d.inicio) h += filaSug('inicio', 'Recortar el comienzo quieto', hmsSug(d.inicio[0] / fps) + ' – ' + hmsSug(d.inicio[1] / fps));
  if (d.final) h += filaSug('final', 'Recortar el final quieto', hmsSug(d.final[0] / fps) + ' – ' + hmsSug(d.final[1] / fps));
  if (d.accion.length) {
    const chips = d.accion.map((e) => `<button type="button" class="ps-chip" data-f="${e.pico}" title="Ir a ese momento">` +
      `${hmsSug(e.pico / fps)}</button>`).join('');
    h += filaSug('accion', d.accion.length === 1 ? 'Cámara lenta en 1 momento de acción' : `Cámara lenta en ${d.accion.length} momentos de acción`,
      '', `<span class="ps-chips">${chips}</span>`);
  }
  if (!h) h = '<p class="sub mini">No encontré tiempo quieto al principio o al final ni picos de acción claros en este clip.</p>';
  $('#psLista').innerHTML = h;
  $('#psAplicar').disabled = !(d.inicio || d.final || d.accion.length);
  $('#psVelFila').hidden = !d.accion.length;
  dibujarCurvaSug();
}

// la curva de actividad del clip: zonas quietas en gris, momentos de acción en ámbar, el umbral punteado
function dibujarCurvaSug() {
  const cv = $('#psCurva');
  ajustarCanvas(cv);
  const c = cv.getContext('2d'), w = cv.width, h = cv.height, dpr = window.devicePixelRatio || 1;
  c.clearRect(0, 0, w, h);
  const d = SG.datos;
  if (!d || !d.serie || !d.serie.length || $('#panelSug').hidden) return;
  const n = d.cuadros, k = d.serie_paso || 1;
  const X = (f) => (f / Math.max(1, n)) * w;
  const vals = d.serie.filter((v) => v !== null);
  const tope = Math.max(60, (d.umbral || 0) * 1.5, ...vals) * 1.05;
  const Y = (v) => h - 3 * dpr - (v / tope) * (h - 8 * dpr);
  c.fillStyle = COL.linea(0.07);
  if (d.inicio) c.fillRect(X(d.inicio[0]), 0, X(d.inicio[1]) - X(d.inicio[0]), h);
  if (d.final) c.fillRect(X(d.final[0]), 0, X(d.final[1]) - X(d.final[0]), h);
  c.fillStyle = 'rgba(244,190,72,0.22)';
  for (const e of d.accion) c.fillRect(X(e.a), 0, Math.max(dpr, X(e.b) - X(e.a)), h);
  c.beginPath();
  let abierto = false;
  d.serie.forEach((v, i) => {
    if (v === null) { abierto = false; return; }
    const x = X(i * k + k / 2), y = Y(v);
    if (!abierto) { c.moveTo(x, y); abierto = true; } else c.lineTo(x, y);
  });
  c.strokeStyle = COL.claro ? '#0b8fc9' : '#5ec8e6';
  c.lineWidth = 1.3 * dpr;
  c.stroke();
  if (d.umbral) {
    c.setLineDash([4 * dpr, 4 * dpr]);
    c.strokeStyle = 'rgba(244,190,72,0.7)';
    c.lineWidth = dpr;
    c.beginPath(); c.moveTo(0, Y(d.umbral)); c.lineTo(w, Y(d.umbral)); c.stroke();
    c.setLineDash([]);
  }
  // cursor
  const f = cuadroActual();
  c.fillStyle = COL.txt;
  c.fillRect(X(f), 0, dpr, h);
}

// ---------------------------------------------------------------- aplicar
// deja en el montaje solo los cuadros de la fuente entre fa y fb; la curva de velocidad se reubica
function recortarFuente(fa, fb) {
  const viejos = segs(), P = inicios();
  const nuevos = [], mapa = [];
  viejos.forEach((s) => {
    const a = Math.max(s.a, fa), b = Math.min(s.b, fb);
    if (b <= a) { mapa.push(null); return; }
    nuevos.push(Object.assign({}, s, { a, b }));
    mapa.push({ j: nuevos.length - 1, a, b });
  });
  if (!nuevos.length) return false;
  const P2 = [0];
  for (const x of nuevos) P2.push(P2[P2.length - 1] + x.b - x.a);
  const pts = [];
  for (const q of velPuntos()) {
    const p = q.t * S.fps;
    let i = 0;
    while (i < viejos.length - 1 && P[i + 1] <= p) i++;
    const s = viejos[i], m = mapa[i];
    if (!m) continue;
    const f = s.rev ? s.b - (p - P[i]) : s.a + (p - P[i]);
    if (f < m.a - 1e-6 || f > m.b + 1e-6) continue;
    const pn = P2[m.j] + (s.rev ? m.b - f : f - m.a);
    pts.push({ t: +(pn / S.fps).toFixed(3), v: q.v });
  }
  S.ed.montaje = nuevos;
  velCfg().puntos = pts.sort((a, b) => a.t - b.t);
  return true;
}
// cámara lenta en los momentos de acción (cuadros de la fuente), en cada lugar del montaje donde aparecen
function camaraLenta(eventos, v) {
  const rampa = RAMPA_SUG * S.fps;
  // dos momentos muy juntos: una sola cámara lenta
  const evs = [];
  for (const e of eventos.slice().sort((a, b) => a.a - b.a)) {
    const u = evs[evs.length - 1];
    if (u && e.a - u.b < 2.2 * rampa) u.b = Math.max(u.b, e.b);
    else evs.push({ a: e.a, b: e.b });
  }
  const P = inicios(), L = largoProg();
  let pts = velPuntos().slice(), n = 0;
  for (const e of evs) {
    segs().forEach((s, i) => {
      const a = Math.max(s.a, e.a), b = Math.min(s.b, e.b);
      if (b - a < 2) return;
      const p0 = s.rev ? P[i] + (s.b - b) : P[i] + (a - s.a), p1 = s.rev ? P[i] + (s.b - a) : P[i] + (b - s.a);
      pts = pts.filter((q) => q.t * S.fps < p0 - 1.5 * rampa || q.t * S.fps > p1 + 1.5 * rampa);
      const poner = (p, val) => { if (p >= 0 && p <= L) pts.push({ t: +(p / S.fps).toFixed(3), v: val }); };
      poner(p0 - rampa, 1); poner(p0, v); poner(p1, v); poner(p1 + rampa, 1);
      n++;
    });
  }
  velCfg().puntos = pts.sort((a, b) => a.t - b.t);
  return n;
}
function aplicarSugerencias() {
  const d = SG.datos;
  if (!d) return;
  const usar = (k) => { const c = document.querySelector('#psLista input[data-s="' + k + '"]'); return !!(c && c.checked); };
  const fa = usar('inicio') && d.inicio ? d.inicio[1] : 0;
  const fb = usar('final') && d.final ? d.final[0] : nCuadros();
  const lentas = usar('accion') ? d.accion.filter((e) => e.b > fa && e.a < fb) : [];
  if (!fa && fb >= nCuadros() && !lentas.length) { cerrarSugerencias(); return; }
  historial();
  const hechos = [];
  if ((fa > 0 || fb < nCuadros()) && recortarFuente(fa, fb)) hechos.push('recorte');
  let n = 0;
  if (lentas.length) n = camaraLenta(lentas, +$('#psVel').value);
  despues(true);
  if (n && $('#panelVel').classList.contains('plegado')) $('#btnPlegVel').click();
  if (window.dibujarVelocidad) dibujarVelocidad();
  cerrarSugerencias();
  toast(hechos.length && n ? 'Listo: recorte y ' + n + (n === 1 ? ' cámara lenta' : ' cámaras lentas') + ' (Ctrl+Z deshace)' :
    n ? 'Listo: ' + n + (n === 1 ? ' cámara lenta' : ' cámaras lentas') + ' (Ctrl+Z deshace)' : 'Listo: recorte aplicado (Ctrl+Z deshace)');
}

// ---------------------------------------------------------------- eventos
$('#btnSugerir').onclick = () => abrirSugerencias();
$('#psCerrar').onclick = cerrarSugerencias;
$('#psCancelar').onclick = cerrarSugerencias;
$('#psAplicar').onclick = aplicarSugerencias;
$('#psLista').addEventListener('click', (e) => {
  const b = e.target.closest('.ps-chip');
  if (!b) return;
  e.preventDefault();
  const f = +b.dataset.f;
  const i = segs().findIndex((s) => f >= s.a && f < s.b);
  if (i < 0) { toast('Ese momento no está en el montaje', true); return; }
  irAProg(progDeFuente(i, f));
  setTimeout(dibujarCurvaSug, 120);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#panelSug').hidden) { e.stopPropagation(); cerrarSugerencias(); } }, true);
video.addEventListener('seeked', () => { if (!$('#panelSug').hidden) dibujarCurvaSug(); });
