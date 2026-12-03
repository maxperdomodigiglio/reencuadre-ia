'use strict';
/* Montaje: el video final es una lista de tramos del original [a, b) en cuadros, en orden (se pueden borrar,
   repetir y agregar). La línea de tiempo muestra el montaje con zoom; arriba, la tira del original completo. */
const MJ = { v0: 0, v1: 1, sel: null, selF: null, porta: null, hist: [], fut: [], seg: 0, drag: null, dragF: null, ultimoP: 0 };
const tiraF = $('#tiraFuente');

// ---------------------------------------------------------------- tramos y posiciones
function segs() { return (S.ed && S.ed.montaje) || []; }
function largoProg() { return segs().reduce((s, x) => s + (x.b - x.a), 0); }
function inicios() { const P = [0]; for (const x of segs()) P.push(P[P.length - 1] + x.b - x.a); return P; }
function progAFuente(p) {
  const L = largoProg(), P = inicios();
  p = clamp(p, 0, Math.max(0, L - 1e-6));
  let i = 0;
  while (i < segs().length - 1 && P[i + 1] <= p) i++;
  return { i, f: segs()[i].a + (p - P[i]) };
}
function progActual() {
  if (!segs().length) return cuadroActual();
  const f = video.currentTime * S.fps, P = inicios();
  const dentro = (k) => k >= 0 && k < segs().length && f >= segs()[k].a - 0.5 && f < segs()[k].b + 0.5;
  let i = MJ.seg;
  if (!dentro(i)) {
    i = segs().findIndex((x, k) => dentro(k));
    if (i < 0) return MJ.ultimoP;
    MJ.seg = i;
  }
  const s = segs()[i];
  MJ.ultimoP = P[i] + clamp(f - s.a, 0, s.b - s.a - 1e-3);
  return MJ.ultimoP;
}
function fueraDelMontaje() { const f = video.currentTime * S.fps; return segs().length > 0 && !segs().some((x) => f >= x.a - 0.5 && f < x.b + 0.5); }
function irAProg(p) {
  if (!segs().length) return;
  const r = progAFuente(p);
  MJ.seg = r.i;
  MJ.ultimoP = Math.floor(r.f) - segs()[r.i].a + inicios()[r.i];
  video.currentTime = (Math.floor(r.f) + 0.3) / S.fps;
  asegurarVisible(MJ.ultimoP);
}
function pasoProg(d) { irAProg(clamp(Math.floor(progActual()) + d, 0, largoProg() - 1)); }
function limitesProg() {
  const out = new Set([0]), P = inicios();
  segs().forEach((s, i) => { out.add(P[i]); for (const c of S.cortes) if (c > s.a && c < s.b) out.add(P[i] + c - s.a); });
  out.add(largoProg());
  return [...out].sort((a, b) => a - b);
}
function saltoCorte(dir) {
  const p = progActual(), cs = limitesProg();
  const t = dir < 0 ? ([...cs].reverse().find((c) => c < p - 1) ?? 0) : (cs.find((c) => c > p + 0.5) ?? cs[cs.length - 1]);
  irAProg(Math.min(t, largoProg() - 1));
}
function tramoEn(p) {
  const cs = limitesProg();
  let a = 0, b = largoProg();
  for (const c of cs) { if (c <= p) a = c; else { b = c; break; } }
  return { p0: a, p1: b };
}

/* Reproducción: salta de un tramo al siguiente y aplica la curva de velocidad. */
function avanceMontaje() {
  if (!segs().length) return;
  const f = video.currentTime * S.fps;
  let s = segs()[MJ.seg];
  if (!s || f < s.a - 2 || f > s.b + 2) {
    const k = segs().findIndex((x) => f >= x.a - 0.5 && f < x.b);
    if (k >= 0) { MJ.seg = k; s = segs()[k]; }
  }
  if (s && f >= s.b - 0.6) {
    if (MJ.seg < segs().length - 1) { MJ.seg++; video.currentTime = (segs()[MJ.seg].a + 0.3) / S.fps; }
    else video.pause();
  }
  if (window.velEn) { const pr = clamp(velEn(progActual() / S.fps), 0.0625, 4); if (Math.abs(video.playbackRate - pr) > 0.01) video.playbackRate = pr; }
  const p = progActual();
  if (p > MJ.v1 || p < MJ.v0) { const w = MJ.v1 - MJ.v0; MJ.v0 = clamp(p - w * 0.1, 0, Math.max(0, largoProg() - w)); MJ.v1 = MJ.v0 + w; }
}

// ---------------------------------------------------------------- zoom y vista
function vistaValida() {
  const L = Math.max(1, largoProg());
  let w = clamp(MJ.v1 - MJ.v0, Math.min(L, 12), L);
  MJ.v0 = clamp(MJ.v0, 0, L - w);
  MJ.v1 = MJ.v0 + w;
}
function zoom(factor, centro) {
  const c = centro ?? progActual();
  const w = MJ.v1 - MJ.v0;
  const nw = w * factor;
  const u = (c - MJ.v0) / Math.max(1e-9, w);
  MJ.v0 = c - u * nw;
  MJ.v1 = MJ.v0 + nw;
  vistaValida();
  dibujarTimeline();
}
function ajustarVista() { MJ.v0 = 0; MJ.v1 = Math.max(1, largoProg()); dibujarTimeline(); }
function asegurarVisible(p) {
  if (p >= MJ.v0 && p <= MJ.v1) return;
  const w = MJ.v1 - MJ.v0;
  MJ.v0 = p - w / 2; MJ.v1 = MJ.v0 + w;
  vistaValida();
}
const xDeP = (p, w) => ((p - MJ.v0) / Math.max(1e-9, MJ.v1 - MJ.v0)) * w;
function pDeEvento(e, cv) { const rc = cv.getBoundingClientRect(); return MJ.v0 + clamp((e.clientX - rc.left) / rc.width, 0, 1) * (MJ.v1 - MJ.v0); }

// ---------------------------------------------------------------- dibujo
function dibujarTimeline() {
  if (!S.ana || !S.ed || !segs().length) return;
  ajustarCanvas(tl);
  const c = tl.getContext('2d'), w = tl.width, h = tl.height, dpr = window.devicePixelRatio || 1;
  const P = inicios(), X = (p) => xDeP(p, w), fps = S.fps;
  c.clearRect(0, 0, w, h);
  // regla de tiempo
  const seg = (MJ.v1 - MJ.v0) / fps;
  const pasos = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const paso = pasos.find((s) => (s / seg) * w >= 80 * dpr) || 600;
  c.font = 10 * dpr + 'px system-ui';
  c.fillStyle = '#6f7888';
  for (let t = Math.ceil(MJ.v0 / fps / paso) * paso; t <= MJ.v1 / fps; t += paso) {
    const x = X(t * fps);
    c.fillRect(x, 0, dpr, 6 * dpr);
    c.fillText(fmt(t).replace(/\.00$/, ''), x + 3 * dpr, 10 * dpr);
  }
  const y0 = 14 * dpr, y1 = h - 12 * dpr;
  const cur = cuadroActual(), siCur = tomaDe(cur);
  // tramos con sus tomas
  segs().forEach((s, i) => {
    const xa = X(P[i]), xb = X(P[i + 1]);
    if (xb < 0 || xa > w) return;
    for (let k = tomaDe(s.a); k < S.cortes.length - 1 && S.cortes[k] < s.b; k++) {
      const a = Math.max(s.a, S.cortes[k]), b = Math.min(s.b, S.cortes[k + 1]);
      const x0 = X(P[i] + a - s.a), x1 = X(P[i] + b - s.a);
      c.fillStyle = k === siCur ? '#2d4a63' : (k % 2 ? '#222b36' : '#1b232d');
      c.fillRect(x0, y0, Math.max(1, x1 - x0), y1 - y0);
      const conf = (S.ed.tomas || {})[k] || {};
      if (conf.modo && conf.modo !== 'auto') { c.fillStyle = '#3ddc97'; c.fillRect(x0, y1 - 3 * dpr, x1 - x0, 3 * dpr); }
      if (S.ed.color && S.ed.color.tomas && S.ed.color.tomas[k]) { c.fillStyle = '#c792ea'; c.fillRect(x0, y0, x1 - x0, 3 * dpr); }
      if (x1 - x0 > 24 * dpr) { c.fillStyle = '#9aa3b2'; c.fillText('T' + (k + 1), x0 + 4 * dpr, y0 + 13 * dpr); }
      if (a === S.cortes[k] && a !== s.a) { c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x0, y0, dpr, y1 - y0); }
    }
    // límite entre tramos del montaje
    if (i > 0) { c.fillStyle = '#0f1115'; c.fillRect(xa - dpr, y0 - 2 * dpr, 2 * dpr, y1 - y0 + 4 * dpr); c.fillStyle = '#ff6b6b'; c.fillRect(xa - dpr, y0 - 2 * dpr, 2 * dpr, 4 * dpr); }
    if (s.a !== (i > 0 ? segs()[i - 1].b : 0) && xb - xa > 60 * dpr) { c.fillStyle = '#6f7888'; c.fillText('desde ' + fmt(s.a / fps), xa + 4 * dpr, y1 - 6 * dpr); }
    // marcas: cambio de sujeto (arriba) y recuadro corregido (abajo)
    for (const [lista, col, arriba] of [[S.ed.cambios || [], '#3ddc97', true], [S.ed.anclas || [], '#45c8ff', false]]) {
      for (const m of lista) {
        const f = m.t * fps;
        if (f < s.a || f >= s.b) continue;
        const x = X(P[i] + f - s.a);
        c.fillStyle = col;
        c.beginPath();
        if (arriba) { c.moveTo(x, y0 + 7 * dpr); c.lineTo(x - 4 * dpr, y0); c.lineTo(x + 4 * dpr, y0); }
        else { c.moveTo(x, y1 - 7 * dpr); c.lineTo(x - 4 * dpr, y1); c.lineTo(x + 4 * dpr, y1); }
        c.fill();
      }
    }
  });
  // selección
  if (MJ.sel) {
    const xa = X(MJ.sel.p0), xb = X(MJ.sel.p1);
    c.fillStyle = 'rgba(255,209,102,0.25)';
    c.fillRect(xa, y0 - 3 * dpr, Math.max(2, xb - xa), y1 - y0 + 6 * dpr);
    c.fillStyle = '#ffd166';
    c.fillRect(xa - dpr, y0 - 3 * dpr, 2 * dpr, y1 - y0 + 6 * dpr);
    c.fillRect(xb - dpr, y0 - 3 * dpr, 2 * dpr, y1 - y0 + 6 * dpr);
  }
  // barra de desplazamiento cuando hay zoom
  const L = largoProg();
  if (MJ.v1 - MJ.v0 < L - 0.5) {
    c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(0, h - 4 * dpr, w, 3 * dpr);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect((MJ.v0 / L) * w, h - 4 * dpr, Math.max(6 * dpr, ((MJ.v1 - MJ.v0) / L) * w), 3 * dpr);
  }
  c.fillStyle = '#fff';
  c.fillRect(X(progActual()) - dpr, 0, 2 * dpr, h - 5 * dpr);
  dibujarTira();
  if (window.dibujarVelocidad) dibujarVelocidad();
  etiquetaSel();
}

function dibujarTira() {
  ajustarCanvas(tiraF);
  const c = tiraF.getContext('2d'), w = tiraF.width, h = tiraF.height, dpr = window.devicePixelRatio || 1;
  const n = nCuadros(), X = (f) => (f / n) * w;
  c.fillStyle = '#1a1414'; c.fillRect(0, 0, w, h);
  for (const s of segs()) { c.fillStyle = 'rgba(61,220,151,0.35)'; c.fillRect(X(s.a), 0, Math.max(1, X(s.b) - X(s.a)), h); }
  c.fillStyle = 'rgba(255,255,255,0.15)';
  for (const k of S.cortes.slice(1, -1)) c.fillRect(X(k), 0, dpr, h);
  if (MJ.selF) {
    c.fillStyle = 'rgba(255,209,102,0.45)';
    c.fillRect(X(MJ.selF.a), 0, Math.max(2, X(MJ.selF.b) - X(MJ.selF.a)), h);
  }
  c.fillStyle = '#fff';
  c.fillRect(X(video.currentTime * S.fps) - dpr, 0, 2 * dpr, h);
}

function etiquetaSel() {
  const L = largoProg(), fps = S.fps;
  let t = `Montaje ${fmt(L / fps)}`;
  if (segs().length > 1) t += ` · ${segs().length} tramos`;
  if (MJ.sel) t += ` · selección ${fmt(MJ.sel.p0 / fps)} → ${fmt(MJ.sel.p1 / fps)} (${((MJ.sel.p1 - MJ.sel.p0) / fps).toFixed(2)} s)`;
  if (MJ.porta) t += ' · copiado ' + (MJ.porta.largo / fps).toFixed(2) + ' s';
  $('#lblSel').textContent = t;
  $('#btnBorrarSel').disabled = !MJ.sel;
  $('#btnCopiar').disabled = !MJ.sel;
  $('#btnDuplicar').disabled = !MJ.sel;
  $('#btnPegar').disabled = !MJ.porta;
  $('#btnDeshacer').disabled = !MJ.hist.length;
  $('#btnRehacer').disabled = !MJ.fut.length;
  $('#btnAgregar').disabled = !MJ.selF;
}

// ---------------------------------------------------------------- edición
function foto() { return JSON.stringify({ m: S.ed.montaje, v: (S.ed.velocidad && S.ed.velocidad.puntos) || [] }); }
function historial() { MJ.hist.push(foto()); if (MJ.hist.length > 80) MJ.hist.shift(); MJ.fut = []; MJ.todo = vistaCompleta(); }
function vistaCompleta() { return MJ.v0 <= 0.5 && MJ.v1 >= largoProg() - 0.5; }
function aplicarFoto(x) {
  const o = JSON.parse(x);
  const todo = vistaCompleta();
  S.ed.montaje = o.m;
  velCfg().puntos = o.v;
  despues(todo);
}
function despues(todo) {
  if (!S.ed.montaje.length) S.ed.montaje = [{ a: 0, b: nCuadros() }];
  if (todo) { MJ.v0 = 0; MJ.v1 = Math.max(1, largoProg()); }
  vistaValida();
  MJ.seg = clamp(MJ.seg, 0, segs().length - 1);
  guardar();
  if (window.etiquetaVelocidad) etiquetaVelocidad();
  dibujarTimeline();
}
function piezas(p0, p1) {
  const out = [], P = inicios();
  segs().forEach((s, i) => {
    const a = Math.max(p0, P[i]), b = Math.min(p1, P[i + 1]);
    if (b > a) out.push({ a: s.a + (a - P[i]), b: s.a + (b - P[i]) });
  });
  return out;
}
function puntosEn(p0, p1) {
  return velPuntos().filter((q) => q.t * S.fps >= p0 && q.t * S.fps <= p1).map((q) => ({ t: q.t - p0 / S.fps, v: q.v }));
}
function selRedondeada() {
  if (!MJ.sel) return null;
  const p0 = Math.round(MJ.sel.p0), p1 = Math.round(MJ.sel.p1);
  return p1 > p0 ? { p0, p1 } : null;
}
function borrarRango(p0, p1) {
  const L = largoProg();
  if (p1 - p0 >= L) { toast('No se puede borrar todo el video', true); return false; }
  historial();
  const d = (p1 - p0) / S.fps;
  S.ed.montaje = piezas(0, p0).concat(piezas(p1, L));
  velCfg().puntos = velPuntos().filter((q) => q.t * S.fps < p0 || q.t * S.fps > p1).map((q) => (q.t * S.fps > p1 ? { t: +(q.t - d).toFixed(3), v: q.v } : q));
  MJ.sel = null;
  despues(MJ.todo);
  irAProg(Math.min(p0, largoProg() - 1));
  return true;
}
function insertar(p, nuevas, puntos) {
  historial();
  const L = largoProg(), largo = nuevas.reduce((s, x) => s + x.b - x.a, 0), d = largo / S.fps;
  S.ed.montaje = piezas(0, p).concat(nuevas.map((x) => ({ a: x.a, b: x.b })), piezas(p, L));
  const pts = velPuntos().map((q) => (q.t * S.fps >= p ? { t: +(q.t + d).toFixed(3), v: q.v } : q));
  for (const q of puntos || []) pts.push({ t: +(q.t + p / S.fps).toFixed(3), v: q.v });
  velCfg().puntos = pts.sort((a, b) => a.t - b.t);
  MJ.sel = { p0: p, p1: p + largo };
  despues(MJ.todo);
  irAProg(Math.min(p, largoProg() - 1));
}
function cortarEnCursor() {
  const p = Math.round(progActual()), P = inicios();
  const i = segs().findIndex((s, k) => p > P[k] && p < P[k + 1]);
  if (i < 0) { toast('El cursor ya está en un corte'); return; }
  historial();
  const s = segs()[i], c = s.a + (p - P[i]);
  S.ed.montaje.splice(i, 1, { a: s.a, b: c }, { a: c, b: s.b });
  despues();
  toast('Cortado en ' + fmt(p / S.fps));
}
function copiar() {
  const r = selRedondeada();
  if (!r) { toast('Primero seleccioná un tramo arrastrando sobre la línea de tiempo', true); return; }
  MJ.porta = { piezas: piezas(r.p0, r.p1), puntos: puntosEn(r.p0, r.p1), largo: r.p1 - r.p0 };
  etiquetaSel();
  toast('Copiado: ' + ((r.p1 - r.p0) / S.fps).toFixed(2) + ' s');
}
function puntoInsercion() {
  const p = Math.round(progActual()), L = largoProg();
  return p >= L - 1 ? L : p;  // en el último cuadro: al final
}
function pegar() {
  if (!MJ.porta) { toast('No hay nada copiado', true); return; }
  insertar(puntoInsercion(), MJ.porta.piezas, MJ.porta.puntos);
  toast('Pegado en ' + fmt(MJ.sel.p0 / S.fps));
}
function duplicar() {
  const r = selRedondeada();
  if (!r) { toast('Seleccioná el tramo a duplicar', true); return; }
  insertar(r.p1, piezas(r.p0, r.p1), puntosEn(r.p0, r.p1));
  toast('Duplicado: la copia quedó seleccionada');
}
function borrarSeleccion() {
  const r = selRedondeada();
  if (!r) { toast('Seleccioná un tramo arrastrando sobre la línea de tiempo', true); return; }
  if (borrarRango(r.p0, r.p1)) toast('Borrado ' + ((r.p1 - r.p0) / S.fps).toFixed(2) + ' s');
}
function deshacer() { if (!MJ.hist.length) return; MJ.fut.push(foto()); aplicarFoto(MJ.hist.pop()); toast('Deshecho'); }
function rehacer() { if (!MJ.fut.length) return; MJ.hist.push(foto()); aplicarFoto(MJ.fut.pop()); toast('Rehecho'); }

// ---------------------------------------------------------------- mouse sobre el montaje
tl.addEventListener('pointerdown', (e) => {
  if (!S.ana) return;
  tl.setPointerCapture(e.pointerId);
  video.pause();
  const p = pDeEvento(e, tl);
  MJ.drag = { p0: p, x0: e.clientX, mov: false, ext: e.shiftKey && MJ.sel ? (Math.abs(p - MJ.sel.p0) < Math.abs(p - MJ.sel.p1) ? MJ.sel.p1 : MJ.sel.p0) : null };
});
tl.addEventListener('pointermove', (e) => {
  if (!MJ.drag) return;
  if (!MJ.drag.mov && Math.abs(e.clientX - MJ.drag.x0) < 4) return;
  MJ.drag.mov = true;
  const p = Math.round(pDeEvento(e, tl)), base = MJ.drag.ext ?? Math.round(MJ.drag.p0);
  MJ.sel = { p0: Math.min(base, p), p1: Math.max(base, p) };
  dibujarTimeline();
});
tl.addEventListener('pointerup', (e) => {
  const d = MJ.drag;
  MJ.drag = null;
  if (!d) return;
  if (!d.mov) {
    const p = pDeEvento(e, tl);
    if (d.ext != null) MJ.sel = { p0: Math.min(d.ext, Math.round(p)), p1: Math.max(d.ext, Math.round(p)) };
    else MJ.sel = null;
    irAProg(Math.floor(p));
  } else if (MJ.sel && MJ.sel.p1 - MJ.sel.p0 < 1) MJ.sel = null;
  dibujarTimeline();
});
tl.addEventListener('dblclick', (e) => {
  MJ.sel = tramoEn(pDeEvento(e, tl));
  dibujarTimeline();
});
function ruedaZoom(e, cv) {
  if (!S.ana) return;
  e.preventDefault();
  const w = MJ.v1 - MJ.v0;
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    const d = (e.shiftKey ? e.deltaY : e.deltaX) || e.deltaY;
    MJ.v0 += (d / cv.getBoundingClientRect().width) * w;
    MJ.v1 = MJ.v0 + w;
    vistaValida();
    dibujarTimeline();
  } else zoom(Math.exp(e.deltaY * 0.0015), pDeEvento(e, cv));
}
tl.addEventListener('wheel', (e) => ruedaZoom(e, tl), { passive: false });
$('#curvaVel').addEventListener('wheel', (e) => ruedaZoom(e, $('#curvaVel')), { passive: false });

// tira del original: marcar un tramo para agregarlo, o ver un cuadro que no está en el montaje
tiraF.addEventListener('pointerdown', (e) => {
  if (!S.ana) return;
  tiraF.setPointerCapture(e.pointerId);
  video.pause();
  const rc = tiraF.getBoundingClientRect();
  MJ.dragF = { f0: clamp((e.clientX - rc.left) / rc.width, 0, 1) * nCuadros(), x0: e.clientX, mov: false };
});
tiraF.addEventListener('pointermove', (e) => {
  const d = MJ.dragF;
  if (!d) return;
  if (!d.mov && Math.abs(e.clientX - d.x0) < 4) return;
  d.mov = true;
  const rc = tiraF.getBoundingClientRect(), f = clamp((e.clientX - rc.left) / rc.width, 0, 1) * nCuadros();
  MJ.selF = { a: Math.round(Math.min(d.f0, f)), b: Math.round(Math.max(d.f0, f)) };
  video.currentTime = (Math.min(f, nCuadros() - 1) + 0.3) / S.fps;
  dibujarTimeline();
});
tiraF.addEventListener('pointerup', () => {
  const d = MJ.dragF;
  MJ.dragF = null;
  if (!d) return;
  if (!d.mov) { MJ.selF = null; video.currentTime = (Math.floor(d.f0) + 0.3) / S.fps; }
  else if (MJ.selF && MJ.selF.b - MJ.selF.a < 2) MJ.selF = null;
  dibujarTimeline();
});

// ---------------------------------------------------------------- botones y teclado
$('#btnCortar').onclick = cortarEnCursor;
$('#btnBorrarSel').onclick = borrarSeleccion;
$('#btnCopiar').onclick = copiar;
$('#btnPegar').onclick = pegar;
$('#btnDuplicar').onclick = duplicar;
$('#btnBorrarToma').onclick = () => { const r = tramoEn(progActual()); if (borrarRango(r.p0, r.p1)) toast('Toma borrada del montaje'); };
$('#btnDeshacer').onclick = deshacer;
$('#btnRehacer').onclick = rehacer;
$('#btnZoomMas').onclick = () => zoom(0.5);
$('#btnZoomMenos').onclick = () => zoom(2);
$('#btnZoomAjustar').onclick = ajustarVista;
$('#btnAgregar').onclick = () => {
  if (!MJ.selF) return;
  insertar(puntoInsercion(), [{ a: MJ.selF.a, b: MJ.selF.b }], []);
  toast('Tramo del original agregado en el cursor');
  MJ.selF = null;
  dibujarTimeline();
};
$('#btnRestaurar').onclick = () => {
  if (segs().length === 1 && segs()[0].a === 0 && segs()[0].b === nCuadros()) return;
  historial();
  S.ed.montaje = [{ a: 0, b: nCuadros() }];
  MJ.sel = null;
  despues();
  ajustarVista();
  toast('Montaje restaurado al video original completo (Ctrl+Z para volver)');
};

function teclaMontaje(e) {
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) rehacer(); else deshacer(); return true; }
  if (ctrl && (k === 'y' || k === 'Y')) { e.preventDefault(); rehacer(); return true; }
  if (ctrl && (k === 'c' || k === 'C')) { e.preventDefault(); copiar(); return true; }
  if (ctrl && (k === 'v' || k === 'V')) { e.preventDefault(); pegar(); return true; }
  if (ctrl && (k === 'd' || k === 'D')) { e.preventDefault(); duplicar(); return true; }
  if (ctrl) return false;
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); borrarSeleccion(); return true; }
  if (k === 's' || k === 'S') { e.preventDefault(); cortarEnCursor(); return true; }
  if (k === 'Escape') { MJ.sel = null; MJ.selF = null; dibujarTimeline(); return true; }
  if (k === '+' || k === '=') { zoom(0.5); return true; }
  if (k === '-' || k === '_') { zoom(2); return true; }
  if (k === 'i' || k === 'I' || k === 'o' || k === 'O') {
    const p = Math.round(progActual());
    const s = MJ.sel || { p0: p, p1: Math.min(largoProg(), p + Math.round(S.fps)) };
    MJ.sel = (k === 'i' || k === 'I') ? { p0: Math.min(p, s.p1 - 1), p1: s.p1 } : { p0: s.p0, p1: Math.max(p, s.p0 + 1) };
    dibujarTimeline();
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- al abrir un proyecto
function initMontaje() {
  const n = nCuadros();
  if (!Array.isArray(S.ed.montaje) || !S.ed.montaje.length) {
    // proyectos anteriores: los "recortes" (segundos del original) pasan a ser tramos del montaje
    const rec = (S.ed.recortes || []).map((r) => [Math.round(r[0] * S.fps), Math.round(r[1] * S.fps)]).sort((a, b) => a[0] - b[0]);
    const m = [];
    let t = 0;
    for (const [a, b] of rec) { if (a > t) m.push({ a: t, b: Math.min(a, n) }); t = Math.max(t, b); }
    if (t < n) m.push({ a: t, b: n });
    if (rec.length && S.ed.velocidad && S.ed.velocidad.puntos) {
      const P = [0];
      for (const x of m) P.push(P[P.length - 1] + x.b - x.a);
      S.ed.velocidad.puntos = S.ed.velocidad.puntos.map((q) => {
        const f = q.t * S.fps, i = m.findIndex((x) => f >= x.a && f < x.b);
        return i < 0 ? null : { t: +((P[i] + f - m[i].a) / S.fps).toFixed(3), v: q.v };
      }).filter(Boolean);
    }
    S.ed.montaje = m.length ? m : [{ a: 0, b: n }];
    S.ed.recortes = [];
  }
  S.ed.montaje = S.ed.montaje.map((x) => ({ a: clamp(Math.round(x.a), 0, n), b: clamp(Math.round(x.b), 0, n) })).filter((x) => x.b > x.a);
  if (!S.ed.montaje.length) S.ed.montaje = [{ a: 0, b: n }];
  Object.assign(MJ, { sel: null, selF: null, hist: [], fut: [], seg: 0, ultimoP: 0 });
  ajustarVista();
}
window.addEventListener('resize', () => { if (S.ana) dibujarTimeline(); });
