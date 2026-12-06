'use strict';
/* Panel de color: espacio de entrada (log o LUT), corrección para todas las tomas o por toma, ruedas lift/gamma/gain,
   LUT creativo. La vista previa usa un LUT 3D que hornea el servidor con la misma matemática que el render. */
const NEUTRO_C = { exposicion: 0, temperatura: 0, tinte: 0, contraste: 1, sombras: 0, luces: 0, saturacion: 1,
  lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0], lift_m: 0, gamma_m: 0, gain_m: 0, lut: '', mezcla: 1 };
const DESL_COLOR = [
  ['exposicion', 'Exposición', -3, 3, 0.05, (v) => (v > 0 ? '+' : '') + v.toFixed(2) + ' EV'],
  ['temperatura', 'Temperatura', -100, 100, 1, (v) => (v > 0 ? '+' : '') + Math.round(v)],
  ['tinte', 'Tinte (verde ↔ magenta)', -100, 100, 1, (v) => (v > 0 ? '+' : '') + Math.round(v)],
  ['contraste', 'Contraste', 0.5, 2, 0.01, (v) => v.toFixed(2)],
  ['sombras', 'Sombras', -100, 100, 1, (v) => (v > 0 ? '+' : '') + Math.round(v)],
  ['luces', 'Luces', -100, 100, 1, (v) => (v > 0 ? '+' : '') + Math.round(v)],
  ['saturacion', 'Saturación', 0, 2, 0.01, (v) => Math.round(v * 100) + '%'],
];
const RUEDAS = [['lift', 'Lift (sombras)', 0.25, 'lift_m', -0.5, 0.5], ['gamma', 'Gamma (medios)', 0.35, 'gamma_m', -1, 1],
  ['gain', 'Gain (luces)', 0.35, 'gain_m', -1, 1]];
const KC = { ambito: 'global', cache: new Map(), lutT: null, clave: null, ruedas: {}, luts: [] };

function colorProy() {
  if (!S.ed.color) S.ed.color = { entrada: 'rec709', lut_entrada: '', global: {}, tomas: {} };
  const c = S.ed.color;
  c.global = Object.assign({}, NEUTRO_C, c.global || {});
  c.tomas = c.tomas || {};
  return c;
}
function tomaActual() { return S.ana ? tomaDe(cuadroActual()) : 0; }
function paramsDe(si) { const c = colorProy(); return Object.assign({}, NEUTRO_C, c.tomas[si] ? c.tomas[si] : c.global); }
function esNeutro(c, p) {
  if ((c.entrada || 'rec709') !== 'rec709') return false;
  for (const [k, v] of Object.entries(NEUTRO_C)) {
    const x = p[k] ?? v;
    if (Array.isArray(v)) { if (x.some((a) => Math.abs(a) > 1e-6)) return false; } else if (typeof v === 'string') { if (x) return false; } else if (Math.abs(x - v) > 1e-6) return false;
  }
  return true;
}
function paramsParaEditar() {
  const c = colorProy(), si = tomaActual();
  if (KC.ambito === 'toma') {
    if (!c.tomas[si]) c.tomas[si] = JSON.parse(JSON.stringify(c.global));
    return c.tomas[si];
  }
  return c.global;
}

// ---------------------------------------------------------------- armado del panel
function initColorSistema(sis) {
  $('#selEntrada').innerHTML = sis.espacios.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('');
  const box = $('#deslColor');
  box.innerHTML = '';
  for (const [k, nom, mn, mx, st] of DESL_COLOR) {
    const l = document.createElement('label');
    l.innerHTML = `${nom} <output id="oc_${k}"></output><input type="range" id="rc_${k}" min="${mn}" max="${mx}" step="${st}">`;
    box.appendChild(l);
  }
  for (const [k, , , , , f] of DESL_COLOR) {
    const r = $('#rc_' + k);
    r.addEventListener('input', () => { const v = Number(r.value); $('#oc_' + k).textContent = f(v); cambioColor(k, v); });
    r.addEventListener('dblclick', () => { r.value = NEUTRO_C[k]; r.dispatchEvent(new Event('input')); });
  }
  const rb = $('#ruedas');
  rb.innerHTML = '';
  for (const [k, nom, K2, km, mn, mx] of RUEDAS) KC.ruedas[k] = new Rueda(rb, k, nom, K2, km, mn, mx);
  cargarLuts();
}

async function cargarLuts() {
  KC.luts = await api('/api/luts').catch(() => []);
  const op = '<option value="">Ninguno</option>' + KC.luts.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  $('#selLutEntrada').innerHTML = op;
  $('#selLutCre').innerHTML = op;
  if (S.ed) pintarColor();
}

function initColorProyecto() {
  colorProy();
  KC.ambito = 'global';
  marcarSeg('#segAmbito', 'global');
  KC.clave = null;
  pintarColor();
  pedirLut();
}

function pintarColor() {
  if (!S.ed || !$('#selEntrada').options.length) return;
  const c = colorProy(), si = tomaActual();
  $('#selEntrada').value = c.entrada || 'rec709';
  $('#boxLutEntrada').hidden = c.entrada !== 'lut';
  $('#selLutEntrada').value = c.lut_entrada || '';
  const p = KC.ambito === 'toma' ? paramsDe(si) : Object.assign({}, NEUTRO_C, c.global);
  for (const [k, , , , , f] of DESL_COLOR) { $('#rc_' + k).value = p[k]; $('#oc_' + k).textContent = f(Number(p[k])); }
  for (const r of Object.values(KC.ruedas)) r.fijar(p[r.clave], p[r.km]);
  $('#selLutCre').value = p.lut || '';
  $('#rngMezcla').value = p.mezcla;
  $('#oMezcla').textContent = Math.round(p.mezcla * 100) + '%';
  actualizarAmbito();
}

function cambioColor(k, v) {
  const c = colorProy(), si = tomaActual();
  const nueva = KC.ambito === 'toma' && !c.tomas[si];
  const p = paramsParaEditar();
  p[k] = v;
  guardar();
  pedirLut();
  if (nueva || KC.ambito === 'global') actualizarAmbito();
}
function actualizarAmbito() {
  const c = colorProy(), si = tomaActual(), propio = !!c.tomas[si];
  if (KC.ambito === 'toma') {
    $('#lblAmbito').textContent = propio ? `La toma ${si + 1} tiene su propio color.` :
      `La toma ${si + 1} usa el color de todas; al cambiar algo pasa a tener el suyo.`;
  } else {
    const n = Object.keys(c.tomas).length;
    $('#lblAmbito').textContent = n ? `${n} toma(s) tienen su propio color (marcadas en violeta en la línea de tiempo).` : 'Cambia todas las tomas.';
  }
  $('#btnCopiarColor').hidden = !(KC.ambito === 'toma' && propio);
}
function colorCambioToma() { pintarColor(); pedirLut(); }

// ---------------------------------------------------------------- LUT de la vista previa
function aplicarLutVista(datos, n) { glO.setLut(datos, n); glV.setLut(datos, n); }
function pedirLut() {
  clearTimeout(KC.lutT);
  KC.lutT = setTimeout(async () => {
    if (!S.p || !S.ed) return;
    const c = colorProy(), si = tomaActual(), p = paramsDe(si);
    if (esNeutro(c, p)) { KC.clave = 'neutro'; aplicarLutVista(null); return; }
    const clave = JSON.stringify([c.entrada, c.lut_entrada, p]);
    if (clave === KC.clave) return;
    KC.clave = clave;
    if (KC.cache.has(clave)) { const x = KC.cache.get(clave); aplicarLutVista(x.d, x.n); return; }
    try {
      const r = await fetch('/api/proyectos/' + S.p.id + '/lut', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ color: { entrada: c.entrada, lut_entrada: c.lut_entrada }, parametros: p }) });
      if (!r.ok) { let m = r.statusText; try { m = (await r.json()).detail; } catch (e) { /* */ } throw new Error(m); }
      const n = Number(r.headers.get('X-Lut-N'));
      const d = new Uint16Array(await r.arrayBuffer());
      KC.cache.set(clave, { d, n });
      if (KC.cache.size > 24) KC.cache.delete(KC.cache.keys().next().value);
      if (KC.clave === clave) aplicarLutVista(d, n);
    } catch (e) { KC.clave = null; toast('Color: ' + e.message, true); }
  }, 90);
}

// ---------------------------------------------------------------- ruedas de color
let IMG_RUEDA = null;
function imagenRueda(px) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const x = c.getContext('2d'), img = x.createImageData(px, px), r0 = px / 2;
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) {
      const dx = (i + 0.5 - r0) / r0, dy = -(j + 0.5 - r0) / r0, rr = Math.hypot(dx, dy);
      const k = (j * px + i) * 4;
      if (rr > 1) { img.data[k + 3] = 0; continue; }
      const h = ((Math.atan2(dy, dx) / (2 * Math.PI)) + 1) % 1, s = rr * 0.85, v = 0.62;
      const f = (n) => { const kk = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(kk, 4 - kk, 1)); };
      img.data[k] = 255 * f(5); img.data[k + 1] = 255 * f(3); img.data[k + 2] = 255 * f(1); img.data[k + 3] = rr > 0.97 ? 120 : 255;
    }
  }
  x.putImageData(img, 0, 0);
  return c;
}
class Rueda {
  constructor(padre, clave, nombre, escala, km, mn, mx) {
    this.clave = clave; this.km = km; this.escala = escala; this.v = [0, 0, 0]; this.m = 0;
    const d = document.createElement('div');
    d.className = 'rueda';
    d.innerHTML = `<b>${nombre}</b><canvas title="Arrastrá para teñir; doble clic = neutro"></canvas><input type="range" min="${mn}" max="${mx}" step="0.01" aria-label="${nombre} general"><span></span>`;
    padre.appendChild(d);
    this.cv = d.querySelector('canvas');
    this.rng = d.querySelector('input');
    this.lbl = d.querySelector('span');
    const dpr = window.devicePixelRatio || 1;
    this.cv.width = this.cv.height = Math.round(92 * dpr);
    if (!IMG_RUEDA || IMG_RUEDA.width !== this.cv.width) IMG_RUEDA = imagenRueda(this.cv.width);
    const mover = (e) => {
      const rc = this.cv.getBoundingClientRect();
      let dx = (e.clientX - rc.left) / rc.width * 2 - 1, dy = -((e.clientY - rc.top) / rc.height * 2 - 1);
      const r = Math.hypot(dx, dy);
      if (r > 1) { dx /= r; dy /= r; }
      const a = Math.atan2(dy, dx), mag = Math.min(1, r) * this.escala;
      this.v = [mag * Math.cos(a), mag * Math.cos(a - 2 * Math.PI / 3), mag * Math.cos(a + 2 * Math.PI / 3)].map((x) => +x.toFixed(4));
      this.dibujar();
      cambioColor(this.clave, this.v.slice());
    };
    this.cv.addEventListener('pointerdown', (e) => { this.cv.setPointerCapture(e.pointerId); this.arr = true; mover(e); });
    this.cv.addEventListener('pointermove', (e) => { if (this.arr) mover(e); });
    this.cv.addEventListener('pointerup', () => { this.arr = false; });
    this.cv.addEventListener('dblclick', () => { this.v = [0, 0, 0]; this.dibujar(); cambioColor(this.clave, [0, 0, 0]); });
    this.rng.addEventListener('input', () => { this.m = Number(this.rng.value); this.etiqueta(); cambioColor(this.km, this.m); });
    this.rng.addEventListener('dblclick', () => { this.rng.value = 0; this.rng.dispatchEvent(new Event('input')); });
    this.dibujar();
  }
  fijar(v, m) { this.v = (v || [0, 0, 0]).slice(); this.m = Number(m || 0); this.rng.value = this.m; this.dibujar(); this.etiqueta(); }
  etiqueta() { this.lbl.textContent = (this.m > 0 ? '+' : '') + this.m.toFixed(2); }
  dibujar() {
    const c = this.cv.getContext('2d'), w = this.cv.width, r0 = w / 2;
    c.clearRect(0, 0, w, w);
    c.drawImage(IMG_RUEDA, 0, 0);
    const [r, g, b] = this.v;
    const cx = (r - (g + b) / 2) / 1.5, cy = (g - b) / Math.sqrt(3);
    const px = r0 + (cx / this.escala) * r0, py = r0 - (cy / this.escala) * r0;
    c.strokeStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.moveTo(r0 - 6, r0); c.lineTo(r0 + 6, r0); c.moveTo(r0, r0 - 6); c.lineTo(r0, r0 + 6); c.stroke();
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2;
    c.beginPath(); c.arc(px, py, 5 * (window.devicePixelRatio || 1), 0, 2 * Math.PI); c.fill(); c.stroke();
  }
}

// ---------------------------------------------------------------- eventos
$('#selEntrada').onchange = (e) => { colorProy().entrada = e.target.value; $('#boxLutEntrada').hidden = e.target.value !== 'lut'; guardar(); pedirLut(); };
$('#selLutEntrada').onchange = (e) => { colorProy().lut_entrada = e.target.value; guardar(); pedirLut(); };
$('#selLutCre').onchange = (e) => cambioColor('lut', e.target.value);
$('#rngMezcla').addEventListener('input', (e) => { $('#oMezcla').textContent = Math.round(e.target.value * 100) + '%'; cambioColor('mezcla', Number(e.target.value)); });
for (const b of document.querySelectorAll('#segAmbito button')) {
  b.onclick = () => { KC.ambito = b.dataset.v; marcarSeg('#segAmbito', b.dataset.v); pintarColor(); };
}
$('#btnResetColor').onclick = () => {
  const c = colorProy(), si = tomaActual();
  if (KC.ambito === 'toma') delete c.tomas[si]; else c.global = Object.assign({}, NEUTRO_C);
  guardar(); pintarColor(); pedirLut();
};
$('#btnCopiarColor').onclick = () => {
  const c = colorProy(), si = tomaActual();
  if (!c.tomas[si]) return;
  c.global = JSON.parse(JSON.stringify(c.tomas[si]));
  c.tomas = {};
  guardar(); pintarColor(); pedirLut();
  toast('Todas las tomas usan ahora este color');
};
$('#btnBalance').onclick = async () => {
  try {
    const c = colorProy();
    const r = await api('/api/proyectos/' + S.p.id + '/balance', { method: 'POST', body: { t: video.currentTime, color: { entrada: c.entrada, lut_entrada: c.lut_entrada } } });
    const p = paramsParaEditar();
    p.temperatura = r.temperatura; p.tinte = r.tinte;
    guardar(); pintarColor(); pedirLut();
    toast(`Balance: temperatura ${r.temperatura > 0 ? '+' : ''}${r.temperatura}, tinte ${r.tinte > 0 ? '+' : ''}${r.tinte}`);
  } catch (e) { toast(e.message, true); }
};
$('#inpLut').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const fd = new FormData();
  fd.append('archivo', f);
  try {
    const r = await api('/api/luts', { method: 'POST', body: fd });
    toast('LUT agregado: ' + r.nombre);
    await cargarLuts();
  } catch (er) { toast(er.message, true); }
  e.target.value = '';
};

// ---------------------------------------------------------------- filtros (looks) con miniaturas en vivo
// Cada filtro cambia solo la parte "creativa" (contraste, saturación, tonos, ruedas, LUT); la exposición y el balance
// que hayas hecho se mantienen (salvo Cálido/Frío, que mueven la temperatura). Se ven sobre el espacio de la cámara
// elegido (D-Log, S-Log, LUT de entrada…), así que se puede probar el look sin renderizar.
const CREATIVOS = { contraste: 1, sombras: 0, luces: 0, saturacion: 1, lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0],
  lift_m: 0, gamma_m: 0, gain_m: 0, lut: '', mezcla: 1 };
const LOOKS = [
  ['natural', 'Natural', {}],
  ['vivo', 'Vivo', { contraste: 1.12, saturacion: 1.28, sombras: -6, luces: -8 }],
  ['calido', 'Cálido', { temperatura: 28, tinte: 4, saturacion: 1.08, gain: [0.03, 0.01, -0.02] }],
  ['frio', 'Frío', { temperatura: -24, saturacion: 0.95, gain: [-0.01, 0.0, 0.03] }],
  ['cine', 'Cine', { contraste: 1.1, saturacion: 1.05, luces: -12, lift: [-0.02, 0.006, 0.03], gain: [0.045, 0.012, -0.035] }],
  ['dorado', 'Hora dorada', { temperatura: 34, tinte: 8, contraste: 1.06, saturacion: 1.14, gain: [0.05, 0.02, -0.04], sombras: 6 }],
  ['pelicula', 'Película', { contraste: 0.88, lift_m: 0.07, saturacion: 0.82, luces: -16, gain: [0.025, 0.012, -0.02] }],
  ['drama', 'Dramático', { contraste: 1.32, sombras: -22, luces: -24, saturacion: 0.86, gamma_m: -0.08 }],
  ['suave', 'Suave', { contraste: 0.9, sombras: 14, luces: -10, saturacion: 0.94, lift_m: 0.03 }],
  ['desat', 'Desaturado', { saturacion: 0.62, contraste: 1.05 }],
  ['bn', 'Blanco y negro', { saturacion: 0, contraste: 1.22, luces: -8 }],
];
const KF = { lista: [], luts: new Map(), base: null, ult: 0, clave: '', gl: null, armada: '' };

function filtrosDisponibles() {
  const l = LOOKS.map(([id, nom, p]) => ({ id, nom, p }));
  for (const n of KC.luts || []) l.push({ id: 'lut:' + n, nom: n.replace(/\.cube$/i, ''), p: { lut: n, mezcla: 1 } });
  return l;
}
function paramsFiltro(f, base) {
  const p = Object.assign({}, NEUTRO_C, base, CREATIVOS, f.p);
  if (!('temperatura' in f.p)) { p.temperatura = base.temperatura; p.tinte = base.tinte; }
  return p;
}
function filtroActivo(base) {
  for (const f of KF.lista) {
    const p = paramsFiltro(f, base);
    if (Object.keys(CREATIVOS).concat(['temperatura', 'tinte']).every((k) => JSON.stringify(p[k]) === JSON.stringify(base[k] ?? NEUTRO_C[k]))) return f.id;
  }
  return null;
}
function armarFiltros() {
  KF.lista = filtrosDisponibles();
  const clave = KF.lista.map((f) => f.id).join('|');
  if (clave === KF.armada) return;
  KF.armada = clave;
  const tira = $('#tiraFiltros');
  tira.innerHTML = KF.lista.map((f) => `<button class="filtro" data-f="${esc(f.id)}" title="${esc(f.nom)}"><canvas></canvas><span>${esc(f.nom)}</span></button>`).join('');
  KF.ult = 0;
}
async function lutFiltro(c, p) {
  if (esNeutro(c, p)) return null;
  const clave = JSON.stringify([c.entrada, c.lut_entrada, p]);
  if (KF.luts.has(clave)) return KF.luts.get(clave);
  const r = await fetch('/api/proyectos/' + S.p.id + '/lut', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ color: { entrada: c.entrada, lut_entrada: c.lut_entrada }, parametros: p }) });
  if (!r.ok) return null;
  const x = { n: Number(r.headers.get('X-Lut-N')), d: new Uint16Array(await r.arrayBuffer()) };
  KF.luts.set(clave, x);
  if (KF.luts.size > 60) KF.luts.delete(KF.luts.keys().next().value);
  return x;
}
let filtrosOcupado = false;
async function actualizarFiltros(r) {
  if ($('#filtros').hidden || !S.p || !S.ed || filtrosOcupado || !video.videoWidth) return;
  const ahora = performance.now();
  const c = colorProy(), si = tomaActual(), base = paramsDe(si);
  const clave = JSON.stringify([c.entrada, c.lut_entrada, base, Math.round(video.currentTime * 10), r.cx | 0, r.cw | 0]);
  if (clave === KF.clave || (!video.paused && ahora - KF.ult < 500)) return;
  KF.clave = clave;
  KF.ult = ahora;
  filtrosOcupado = true;
  try {
    armarFiltros();
    if (!KF.gl) { const cv = document.createElement('canvas'); cv.width = 112; cv.height = 200; KF.gl = new VistaGL(cv); }
    const g = KF.gl;
    const act = filtroActivo(base);
    const pts = window.mallaPersp ? mallaPersp(r, video.currentTime * S.fps) : null;
    const botones = $('#tiraFiltros').children;
    for (let i = 0; i < KF.lista.length; i++) {
      const f = KF.lista[i], b = botones[i];
      if (!b) break;
      b.classList.toggle('on', f.id === act);
      const lut = await lutFiltro(c, paramsFiltro(f, base));
      if (lut) g.setLut(lut.d, lut.n); else g.setLut(null);
      if (pts) {
        const uv = new Float32Array(pts.length);
        for (let k = 0; k < pts.length; k += 2) { uv[k] = pts[k] / S.W; uv[k + 1] = pts[k + 1] / S.H; }
        g.dibujarMalla(video, uv, MALLA_NX, MALLA_NY, true);
      } else {
        const kx = video.videoWidth / S.W, ky = video.videoHeight / S.H;
        g.dibujar(video, (r.cx - r.cw / 2) * kx, (r.cy - r.ch / 2) * ky, r.cw * kx, r.ch * ky, true);
      }
      const cv = b.querySelector('canvas');
      if (cv.width !== 112) { cv.width = 112; cv.height = 200; }
      cv.getContext('2d').drawImage(g.c, 0, 0, 112, 200);
    }
  } catch (e) { /* las miniaturas son opcionales */ } finally { filtrosOcupado = false; }
}
$('#tiraFiltros').addEventListener('click', (e) => {
  const b = e.target.closest('.filtro');
  if (!b) return;
  const f = KF.lista.find((x) => x.id === b.dataset.f);
  if (!f) return;
  const c = colorProy(), si = tomaActual();
  const nueva = KC.ambito === 'toma' && !c.tomas[si];
  const p = paramsParaEditar();
  Object.assign(p, paramsFiltro(f, Object.assign({}, NEUTRO_C, p)));
  pintarColor();
  guardar();
  pedirLut();
  if (nueva || KC.ambito === 'global') actualizarAmbito();
  KF.clave = '';
  toast('Filtro: ' + f.nom + (KC.ambito === 'toma' ? ' (solo esta toma)' : ''));
});
