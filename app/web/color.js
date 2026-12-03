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
