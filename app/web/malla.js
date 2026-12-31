'use strict';
/* Deformación con puntos: se arrastran puntos sobre el resultado y la imagen los sigue, como una tela elástica.
   Misma cuenta que motor/malla.py. En la edición: S.ed.malla = { activo, n, puntos: [[dx, dy]…], ajustes, espejo }. */
const MA = { cache: null, clave: '', drag: null, sel: -1, atras: [], comparar: false };
const MA_AJ = [['curva', '#rngMaCurva', '#oMaCurva'], ['alto', '#rngMaAlto', '#oMaAlto'], ['ancho', '#rngMaAncho', '#oMaAncho'], ['fuga', '#rngMaFuga', '#oMaFuga']];

function mallaActual() {
  const m = (S.ed && S.ed.malla) || {};
  const n = Math.min(9, Math.max(3, m.n | 0 || 5));
  const puntos = m.puntos && m.puntos.length === n * n ? m.puntos : Array.from({ length: n * n }, () => [0, 0]);
  return { activo: !!m.activo, n, puntos, ajustes: Object.assign({ curva: 0, alto: 0, ancho: 0, fuga: 0 }, m.ajustes || {}), espejo: m.espejo !== false };
}
function mallaNeutra(m) { return Object.values(m.ajustes).every((v) => Math.abs(v) < 1e-4) && m.puntos.every((p) => Math.abs(p[0]) < 1e-5 && Math.abs(p[1]) < 1e-5); }
function maPesos(t) { return [-0.5 * t + t * t - 0.5 * t * t * t, 1 - 2.5 * t * t + 1.5 * t * t * t, 0.5 * t + 2 * t * t - 1.5 * t * t * t, -0.5 * t * t + 0.5 * t * t * t]; }
function maPuntos(x, y, m) {
  const n = m.n, px = (x + 1) / 2 * (n - 1), py = (y + 1) / 2 * (n - 1);
  const ix = Math.min(Math.max(Math.floor(px), 0), n - 2), iy = Math.min(Math.max(Math.floor(py), 0), n - 2);
  const wx = maPesos(px - ix), wy = maPesos(py - iy);
  let dx = 0, dy = 0;
  for (let j = 0; j < 4; j++) {
    const f = Math.min(Math.max(iy + j - 1, 0), n - 1) * n;
    for (let i = 0; i < 4; i++) {
      const q = m.puntos[f + Math.min(Math.max(ix + i - 1, 0), n - 1)], w = wx[i] * wy[j];
      dx += w * q[0]; dy += w * q[1];
    }
  }
  return [dx, dy];
}
function maAjustes(x, y, a) {
  let dx = 0, dy = 0;
  const c = 0.3 * a.curva;
  if (c > 0) { dx += c * x * (1 - y * y); dy += c * y * (1 - x * x); } else if (c < 0) { dx -= c * x * y * y; dy -= c * y * x * x; }
  dy += 0.38 * a.alto * y * (1 - y * y);
  dx += 0.38 * a.ancho * x * (1 - x * x);
  const f = 0.5 * a.fuga;
  dx += Math.abs(f) * x * (1 + (f >= 0 ? 1 : -1) * y) / 2;
  return [dx, dy];
}
function mallaMueve(x, y, m) { const a = maAjustes(x, y, m.ajustes), p = maPuntos(x, y, m); return [x + a[0] + p[0], y + a[1] + p[1]]; }

/* Para la vista previa: qué lugar de la imagen va en cada vértice de una malla de nx x ny (null = sin deformar). */
function mallaVertices(nx, ny) {
  if (!S.ed || !S.ed.malla || !S.ed.malla.activo || MA.comparar) return null;
  const clave = nx + 'x' + ny + JSON.stringify(S.ed.malla);
  if (clave === MA.clave) return MA.cache;
  const m = mallaActual();
  let out = null;
  if (!mallaNeutra(m)) {
    out = new Float64Array((nx + 1) * (ny + 1) * 2);
    const lim = (v) => Math.min(1, Math.max(-1, v));
    for (let j = 0, k = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++, k += 2) {
        const u = i / nx * 2 - 1, v = j / ny * 2 - 1;
        let x = u, y = v;
        for (let q = 0; q < 60; q++) {
          const f = mallaMueve(x, y, m), ex = u - f[0], ey = v - f[1];
          x = lim(x + 0.5 * ex); y = lim(y + 0.5 * ey);
          if (Math.abs(ex) + Math.abs(ey) < 1e-5) break;
        }
        out[k] = x; out[k + 1] = y;
      }
    }
  }
  MA.clave = clave; MA.cache = out;
  return out;
}

// ------------------------------------------------------------------ panel
function pintarMalla() {
  if (!S.ed) return;
  const m = mallaActual();
  $('#chkMalla').checked = m.activo;
  $('#boxMalla').hidden = !m.activo;
  $('#chkMaEspejo').checked = m.espejo;
  marcarSeg('#segMaN', String(m.n));
  for (const [k, r, o] of MA_AJ) { $(r).value = m.ajustes[k]; $(o).textContent = Math.round(m.ajustes[k] * 100); }
  $('#btnMaDeshacer').disabled = !MA.atras.length;
  $('#btnMaReset').disabled = mallaNeutra(m);
}
function recordarMalla() {
  MA.atras.push(JSON.stringify(S.ed.malla || null));
  if (MA.atras.length > 60) MA.atras.shift();
}
function ponerMalla(cambios) {
  S.ed.malla = Object.assign(mallaActual(), cambios);
  pintarMalla();
  guardar();
}
function iniciarMalla() { MA.atras = []; MA.sel = -1; MA.drag = null; MA.clave = ''; MA.comparar = false; pintarMalla(); }

$('#chkMalla').onchange = (e) => { recordarMalla(); ponerMalla({ activo: e.target.checked }); };
$('#chkMaEspejo').onchange = (e) => ponerMalla({ espejo: e.target.checked });
for (const b of document.querySelectorAll('#segMaN button')) {
  b.onclick = () => {  // otra cantidad de puntos: conserva la forma que ya tenía
    const m = mallaActual(), n = +b.dataset.v;
    if (n === m.n) return;
    recordarMalla();
    const p = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) p.push(maPuntos(i / (n - 1) * 2 - 1, j / (n - 1) * 2 - 1, m).map((v) => +v.toFixed(5)));
    MA.sel = -1;
    ponerMalla({ n, puntos: p });
  };
}
for (const [k, r] of MA_AJ) {
  $(r).addEventListener('pointerdown', recordarMalla);
  $(r).addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow') && !e.repeat) recordarMalla(); });
  $(r).oninput = (e) => { let v = +e.target.value; if (Math.abs(v) < 0.03) v = 0; ponerMalla({ ajustes: Object.assign({}, mallaActual().ajustes, { [k]: v }) }); };
}
$('#btnMaReset').onclick = () => { recordarMalla(); ponerMalla({ puntos: [], ajustes: { curva: 0, alto: 0, ancho: 0, fuga: 0 } }); };
$('#btnMaDeshacer').onclick = () => {
  if (!MA.atras.length) return;
  const a = JSON.parse(MA.atras.pop());
  if (a) S.ed.malla = a; else delete S.ed.malla;
  pintarMalla(); guardar();
};
{
  const b = $('#btnMaComparar'), ver = (v) => { MA.comparar = v; b.classList.toggle('on', v); };
  b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); ver(true); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) b.addEventListener(ev, () => ver(false));
  b.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); ver(true); } });
  b.addEventListener('keyup', () => ver(false));
}

// ------------------------------------------------------------------ puntos sobre el resultado
const maCv = $('#mallaOv');
const maVisible = () => document.body.dataset.etapa === 'deforma' && !!(S.ed && S.ed.malla && S.ed.malla.activo);
// lugar en pantalla de cada punto (los del borde que salieron del cuadro se muestran sobre el borde)
function maPantalla(m, w, h) {
  const r = [], g = 7;
  for (let j = 0; j < m.n; j++) for (let i = 0; i < m.n; i++) {
    const p = mallaMueve(i / (m.n - 1) * 2 - 1, j / (m.n - 1) * 2 - 1, m);
    r.push([Math.min(w - g, Math.max(g, (p[0] + 1) / 2 * w)), Math.min(h - g, Math.max(g, (p[1] + 1) / 2 * h))]);
  }
  return r;
}
function dibujarMallaOv() {
  const ver = maVisible();
  if (maCv.hidden === ver) maCv.hidden = !ver;
  if (!ver) return;
  const w = vert.clientWidth, h = vert.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!w || !h) return;
  if (maCv.width !== Math.round(w * dpr) || maCv.height !== Math.round(h * dpr)) {
    maCv.width = Math.round(w * dpr); maCv.height = Math.round(h * dpr); maCv.style.width = w + 'px'; maCv.style.height = h + 'px';
  }
  const m = mallaActual(), c = maCv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  if (MA.comparar) return;
  const P = (x, y) => { const p = mallaMueve(x, y, m); return [(p[0] + 1) / 2 * w, (p[1] + 1) / 2 * h]; };
  const linea = () => {
    c.beginPath();
    for (let j = 0; j < m.n; j++) {
      const q = j / (m.n - 1) * 2 - 1;
      for (let i = 0; i <= 32; i++) { const a = P(i / 16 - 1, q); if (i) c.lineTo(...a); else c.moveTo(...a); }
      for (let i = 0; i <= 32; i++) { const a = P(q, i / 16 - 1); if (i) c.lineTo(...a); else c.moveTo(...a); }
    }
    c.stroke();
  };
  c.strokeStyle = 'rgba(0,0,0,.45)'; c.lineWidth = 2.6; linea();
  c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1; linea();
  maPantalla(m, w, h).forEach(([x, y], k) => {
    const mov = Math.abs(m.puntos[k][0]) + Math.abs(m.puntos[k][1]) > 1e-4;
    c.beginPath(); c.arc(x, y, k === MA.sel ? 7 : 5, 0, 7);
    c.fillStyle = k === MA.sel ? '#ffd166' : mov ? COL.acento : '#fff'; c.fill();
    c.strokeStyle = '#000'; c.lineWidth = 1.5; c.stroke();
  });
}
function maCerca(e) {
  const b = maCv.getBoundingClientRect(), m = mallaActual(), x = e.clientX - b.left, y = e.clientY - b.top;
  let k = -1, d = e.pointerType === 'touch' ? 34 : 20;
  maPantalla(m, b.width, b.height).forEach((p, i) => { const q = Math.hypot(p[0] - x, p[1] - y); if (q < d) { d = q; k = i; } });
  return k;
}
/* Mueve un punto: no se cruza con los vecinos y los del borde solo van hacia afuera o a lo largo del borde. */
function moverPunto(m, k, dx, dy) {
  const n = m.n, i = k % n, j = (k - i) / n, paso = 2 / (n - 1), min = 0.25 * paso;
  const rx = i * paso - 1, ry = j * paso - 1, lim = (v, a, b) => (a > b ? (a + b) / 2 : Math.min(b, Math.max(a, v)));
  const pos = (ii, jj, e) => (e ? jj : ii) * paso - 1 + m.puntos[jj * n + ii][e];
  const L = i ? pos(i - 1, j, 0) + min : -1.5, R = i < n - 1 ? pos(i + 1, j, 0) - min : 1.5;
  const A = j ? pos(i, j - 1, 1) + min : -1.5, B = j < n - 1 ? pos(i, j + 1, 1) - min : 1.5;
  let x = lim(rx + dx, L, R) - rx, y = lim(ry + dy, A, B) - ry;
  if (i === 0) x = Math.min(0, x); if (i === n - 1) x = Math.max(0, x);
  if (j === 0) y = Math.min(0, y); if (j === n - 1) y = Math.max(0, y);
  if (m.espejo && i * 2 === n - 1) x = 0;
  const p = m.puntos.map((q) => q.slice());
  p[k] = [+x.toFixed(5), +y.toFixed(5)];
  if (m.espejo) p[j * n + (n - 1 - i)] = [i * 2 === n - 1 ? 0 : +(-x).toFixed(5), +y.toFixed(5)];
  return p;
}
maCv.addEventListener('pointerdown', (e) => {
  const k = maCerca(e);
  MA.sel = k;
  if (k < 0) return;
  e.preventDefault(); maCv.focus({ preventScroll: true });
  if (window.detener) detener();
  recordarMalla();
  const q = mallaActual().puntos[k];
  MA.drag = { k, x: e.clientX, y: e.clientY, dx: q[0], dy: q[1] };
  maCv.setPointerCapture(e.pointerId);
});
maCv.addEventListener('pointermove', (e) => {
  const d = MA.drag;
  if (!d) { maCv.style.cursor = maCerca(e) >= 0 ? 'grab' : 'default'; return; }
  const b = maCv.getBoundingClientRect(), f = e.shiftKey ? 0.25 : 1;
  ponerMalla({ puntos: moverPunto(mallaActual(), d.k, d.dx + (e.clientX - d.x) / b.width * 2 * f, d.dy + (e.clientY - d.y) / b.height * 2 * f) });
});
for (const ev of ['pointerup', 'pointercancel']) maCv.addEventListener(ev, () => {
  if (MA.drag && MA.atras.length && MA.atras[MA.atras.length - 1] === JSON.stringify(S.ed.malla)) MA.atras.pop();  // clic sin mover
  MA.drag = null; pintarMalla();
});
maCv.addEventListener('dblclick', (e) => {  // doble clic: el punto vuelve a su lugar
  e.stopPropagation();
  const k = maCerca(e);
  if (k >= 0) { recordarMalla(); ponerMalla({ puntos: moverPunto(mallaActual(), k, 0, 0) }); }
});
maCv.addEventListener('keydown', (e) => {  // flechas: el punto elegido, de a poquito
  const f = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!f || MA.sel < 0) return;
  e.preventDefault(); e.stopPropagation();
  if (!e.repeat) recordarMalla();
  const m = mallaActual(), q = m.puntos[MA.sel], s = e.shiftKey ? 0.02 : 0.005;
  ponerMalla({ puntos: moverPunto(m, MA.sel, q[0] + f[0] * s, q[1] + f[1] * s) });
});
