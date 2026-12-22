'use strict';
/* Curva de velocidad sobre la línea de tiempo: puntos (segundo, velocidad) que se arrastran arriba/abajo.
   Abajo de 100 % = cámara lenta (el render genera los cuadros que faltan con optical flow); arriba = más rápido. */
const VEL = { drag: null, hover: null, VMIN: 0.1, VMAX: 4 };
const curvaCv = $('#curvaVel');

function velCfg() {
  if (!S.ed.velocidad) S.ed.velocidad = { puntos: [], curva: 'suave' };
  return S.ed.velocidad;
}
function velPuntos() { return (S.ed && S.ed.velocidad && S.ed.velocidad.puntos) || []; }
function velEn(t) {
  const pts = velPuntos().slice().sort((a, b) => a.t - b.t);
  if (!pts.length) return 1;
  if (t <= pts[0].t) return pts[0].v;
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].v;
  let i = 0;
  while (i < pts.length - 2 && pts[i + 1].t <= t) i++;
  const a = pts[i], b = pts[i + 1];
  let u = (t - a.t) / Math.max(1e-9, b.t - a.t);
  if ((S.ed.velocidad.curva || 'suave') === 'suave') u = u * u * (3 - 2 * u);
  return Math.exp(Math.log(a.v) + (Math.log(b.v) - Math.log(a.v)) * u);
}
function velActiva() { return velPuntos().some((p) => Math.abs(p.v - 1) > 1e-3); }
const durFuente = () => (S.ana ? Math.max(1, largoProg()) / S.fps : 1);  // duración del montaje (antes de la velocidad)
function velY(v, h) { const p = 8; return p + (1 - (Math.log(v) - Math.log(VEL.VMIN)) / (Math.log(VEL.VMAX) - Math.log(VEL.VMIN))) * (h - 2 * p); }
function velV(y, h) {
  const p = 8;
  const f = 1 - (y - p) / (h - 2 * p);
  let v = Math.exp(Math.log(VEL.VMIN) + clamp(f, 0, 1) * (Math.log(VEL.VMAX) - Math.log(VEL.VMIN)));
  if (Math.abs(Math.log(v)) < 0.06) v = 1;
  return +v.toFixed(3);
}
function duracionFinal() {
  const d = durFuente(), h = 1 / (S.fps * 4);
  let tot = 0;
  for (let u = 0; u < d; u += h) tot += h / velEn(u);
  return tot;
}

function dibujarVelocidad() {
  if (!S.ana || !S.ed) return;
  ajustarCanvas(curvaCv);
  const c = curvaCv.getContext('2d'), w = curvaCv.width, h = curvaCv.height, dpr = window.devicePixelRatio || 1;
  const X = (t) => xDeP(t * S.fps, w);
  c.clearRect(0, 0, w, h);
  for (const p of limitesProg().slice(1, -1)) { c.fillStyle = COL.linea(0.08); c.fillRect(xDeP(p, w), 0, dpr, h); }
  const P = inicios();
  for (let i = 1; i < P.length - 1; i++) { c.fillStyle = 'rgba(255,107,107,0.35)'; c.fillRect(xDeP(P[i], w) - dpr, 0, 2 * dpr, h); }
  c.font = 10 * dpr + 'px system-ui';
  for (const v of [0.25, 0.5, 1, 2, 4]) {
    const y = velY(v, h);
    c.fillStyle = v === 1 ? COL.linea(0.35) : COL.linea(0.1);
    c.fillRect(0, y, w, v === 1 ? dpr : 1);
    c.fillStyle = COL.sub;
    c.fillText(Math.round(v * 100) + '%', 3 * dpr, y - 2 * dpr);
  }
  // relleno: lento en cian, rápido en ámbar
  const y1 = velY(1, h);
  const tDeX = (x) => (MJ.v0 + (x / w) * (MJ.v1 - MJ.v0)) / S.fps;
  for (let x = 0; x < w; x += Math.max(1, Math.round(dpr))) {
    const v = velEn(tDeX(x)), y = velY(v, h);
    if (Math.abs(v - 1) < 1e-3) continue;
    c.fillStyle = v < 1 ? 'rgba(69,200,255,' + (COL.claro ? 0.3 : 0.22) + ')' : 'rgba(255,209,102,' + (COL.claro ? 0.4 : 0.22) + ')';
    c.fillRect(x, Math.min(y, y1), Math.max(1, dpr), Math.abs(y - y1));
  }
  c.strokeStyle = COL.acentoTxt; c.lineWidth = 2 * dpr; c.beginPath();
  for (let x = 0; x <= w; x += 2) { const y = velY(velEn(tDeX(x)), h); if (x) c.lineTo(x, y); else c.moveTo(x, y); }
  c.stroke();
  velPuntos().forEach((p, i) => {
    const on = VEL.drag && VEL.drag.i === i, hv = VEL.hover === i;
    c.fillStyle = on ? '#ffd166' : hv ? COL.txt : COL.acento;
    c.strokeStyle = COL.bg2; c.lineWidth = 2 * dpr;
    c.beginPath(); c.arc(X(p.t), velY(p.v, h), (on || hv ? 6 : 5) * dpr, 0, 2 * Math.PI); c.fill(); c.stroke();
    if (on || hv) { c.fillStyle = COL.txt; c.fillText(Math.round(p.v * 100) + '% · ' + fmt(p.t), Math.min(X(p.t) + 8 * dpr, w - 90 * dpr), velY(p.v, h) - 8 * dpr); }
  });
  c.fillStyle = COL.txt;
  c.fillRect(xDeP(progActual(), w) - dpr, 0, 2 * dpr, h);
}

function etiquetaVelocidad() {
  const act = velActiva();
  $('#lblVel').textContent = act ? `Duración final ${fmt(duracionFinal())} (original ${fmt(durFuente())})` : '';
  $('#lblAudio').textContent = act ? '(con curva de velocidad se exporta sin audio)' : '';
  $('#selCurva').value = (S.ed.velocidad && S.ed.velocidad.curva) || 'suave';
}

function puntoCerca(e) {
  const rc = curvaCv.getBoundingClientRect();
  let best = -1, bd = 12;
  velPuntos().forEach((p, i) => {
    const px = xDeP(p.t * S.fps, rc.width), py = velY(p.v, rc.height);
    const dd = Math.hypot(px - (e.clientX - rc.left), py - (e.clientY - rc.top));
    if (dd < bd) { bd = dd; best = i; }
  });
  return best;
}
function posicion(e) {
  const rc = curvaCv.getBoundingClientRect();
  return { t: pDeEvento(e, curvaCv) / S.fps, v: velV(e.clientY - rc.top, rc.height) };
}
curvaCv.addEventListener('pointerdown', (e) => {
  if (!S.ana) return;
  historial();
  curvaCv.setPointerCapture(e.pointerId);
  const cfg = velCfg();
  let i = puntoCerca(e);
  if (i < 0) {
    const q = posicion(e);
    // sin puntos antes/después: se agregan anclas al 100 % para que el cambio sea una rampa solo en ese momento
    const antes = cfg.puntos.some((p) => p.t < q.t), despues = cfg.puntos.some((p) => p.t > q.t);
    if (!antes && q.t > 0.7) cfg.puntos.push({ t: +(q.t - 0.6).toFixed(3), v: 1 });
    if (!despues && q.t < durFuente() - 0.7) cfg.puntos.push({ t: +(q.t + 0.6).toFixed(3), v: 1 });
    cfg.puntos.push({ t: +q.t.toFixed(3), v: q.v });
    cfg.puntos.sort((a, b) => a.t - b.t);
    i = cfg.puntos.findIndex((p) => Math.abs(p.t - +q.t.toFixed(3)) < 1e-9);
  }
  VEL.drag = { i };
  video.pause();
  dibujarVelocidad();
});
curvaCv.addEventListener('pointermove', (e) => {
  if (!S.ana) return;
  if (!VEL.drag) { const h = puntoCerca(e); if (h !== VEL.hover) { VEL.hover = h; dibujarVelocidad(); } curvaCv.style.cursor = h >= 0 ? 'grab' : 'crosshair'; return; }
  const pts = velCfg().puntos, i = VEL.drag.i, q = posicion(e);
  const lo = i > 0 ? pts[i - 1].t + 0.05 : 0, hi = i < pts.length - 1 ? pts[i + 1].t - 0.05 : durFuente();
  pts[i].t = +clamp(q.t, lo, Math.max(lo, hi)).toFixed(3);
  pts[i].v = q.v;
  dibujarVelocidad();
  $('#lblVel').textContent = Math.round(pts[i].v * 100) + '% en ' + fmt(pts[i].t);
});
curvaCv.addEventListener('pointerup', () => {
  if (!VEL.drag) return;
  VEL.drag = null;
  guardar();
  etiquetaVelocidad();
  dibujarVelocidad();
});
curvaCv.addEventListener('dblclick', (e) => {
  const i = puntoCerca(e);
  if (i < 0) return;
  historial();
  velCfg().puntos.splice(i, 1);
  guardar(); etiquetaVelocidad(); dibujarVelocidad();
});
$('#selCurva').onchange = (e) => { velCfg().curva = e.target.value; guardar(); etiquetaVelocidad(); dibujarVelocidad(); };
$('#btnVelReset').onclick = () => { historial(); velCfg().puntos = []; video.playbackRate = 1; guardar(); etiquetaVelocidad(); dibujarVelocidad(); toast('Velocidad normal en todo el video'); };
video.addEventListener('pause', () => { video.playbackRate = 1; });
