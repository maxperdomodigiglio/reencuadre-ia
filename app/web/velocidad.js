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
const durFuente = () => (S.ana ? S.ana.cuadros / S.fps : 1);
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
  for (let u = 0; u < d; u += h) { if (!enRecorte(u)) tot += h / velEn(u); }
  return tot;
}

function dibujarVelocidad() {
  if (!S.ana || !S.ed) return;
  ajustarCanvas(curvaCv);
  const c = curvaCv.getContext('2d'), w = curvaCv.width, h = curvaCv.height, dpr = window.devicePixelRatio || 1;
  const d = durFuente(), X = (t) => (t / d) * w;
  c.clearRect(0, 0, w, h);
  for (let i = 1; i < S.cortes.length - 1; i++) { c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(X(S.cortes[i] / S.fps), 0, dpr, h); }
  for (const r of S.ed.recortes || []) { c.fillStyle = 'rgba(255,80,90,0.25)'; c.fillRect(X(r[0]), 0, Math.max(2, X(r[1]) - X(r[0])), h); }
  c.font = 10 * dpr + 'px system-ui';
  for (const v of [0.25, 0.5, 1, 2, 4]) {
    const y = velY(v, h);
    c.fillStyle = v === 1 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.1)';
    c.fillRect(0, y, w, v === 1 ? dpr : 1);
    c.fillStyle = '#6f7888';
    c.fillText(Math.round(v * 100) + '%', 3 * dpr, y - 2 * dpr);
  }
  // relleno: lento en cian, rápido en ámbar
  const y1 = velY(1, h);
  for (let x = 0; x < w; x += Math.max(1, Math.round(dpr))) {
    const v = velEn((x / w) * d), y = velY(v, h);
    if (Math.abs(v - 1) < 1e-3) continue;
    c.fillStyle = v < 1 ? 'rgba(69,200,255,0.22)' : 'rgba(255,209,102,0.22)';
    c.fillRect(x, Math.min(y, y1), Math.max(1, dpr), Math.abs(y - y1));
  }
  c.strokeStyle = '#3ddc97'; c.lineWidth = 2 * dpr; c.beginPath();
  for (let x = 0; x <= w; x += 2) { const y = velY(velEn((x / w) * d), h); if (x) c.lineTo(x, y); else c.moveTo(x, y); }
  c.stroke();
  velPuntos().forEach((p, i) => {
    const on = VEL.drag && VEL.drag.i === i, hv = VEL.hover === i;
    c.fillStyle = on ? '#ffd166' : hv ? '#fff' : '#3ddc97';
    c.strokeStyle = '#06110c'; c.lineWidth = 2 * dpr;
    c.beginPath(); c.arc(X(p.t), velY(p.v, h), (on || hv ? 6 : 5) * dpr, 0, 2 * Math.PI); c.fill(); c.stroke();
    if (on || hv) { c.fillStyle = '#fff'; c.fillText(Math.round(p.v * 100) + '% · ' + fmt(p.t), Math.min(X(p.t) + 8 * dpr, w - 90 * dpr), velY(p.v, h) - 8 * dpr); }
  });
  c.fillStyle = '#fff';
  c.fillRect(X(video.currentTime) - dpr, 0, 2 * dpr, h);
}

function etiquetaVelocidad() {
  const act = velActiva();
  $('#lblVel').textContent = act ? `Duración final ${fmt(duracionFinal())} (original ${fmt(durFuente())})` : '';
  $('#lblAudio').textContent = act ? '(con curva de velocidad se exporta sin audio)' : '';
  $('#selCurva').value = (S.ed.velocidad && S.ed.velocidad.curva) || 'suave';
}

function puntoCerca(e) {
  const rc = curvaCv.getBoundingClientRect(), d = durFuente();
  let best = -1, bd = 12;
  velPuntos().forEach((p, i) => {
    const px = (p.t / d) * rc.width, py = velY(p.v, rc.height);
    const dd = Math.hypot(px - (e.clientX - rc.left), py - (e.clientY - rc.top));
    if (dd < bd) { bd = dd; best = i; }
  });
  return best;
}
function posicion(e) {
  const rc = curvaCv.getBoundingClientRect();
  return { t: clamp((e.clientX - rc.left) / rc.width, 0, 1) * durFuente(), v: velV(e.clientY - rc.top, rc.height) };
}
curvaCv.addEventListener('pointerdown', (e) => {
  if (!S.ana) return;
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
  velCfg().puntos.splice(i, 1);
  guardar(); etiquetaVelocidad(); dibujarVelocidad();
});
$('#selCurva').onchange = (e) => { velCfg().curva = e.target.value; guardar(); etiquetaVelocidad(); dibujarVelocidad(); };
$('#btnVelReset').onclick = () => { velCfg().puntos = []; video.playbackRate = 1; guardar(); etiquetaVelocidad(); dibujarVelocidad(); toast('Velocidad normal en todo el video'); };
video.addEventListener('pause', () => { video.playbackRate = 1; });
