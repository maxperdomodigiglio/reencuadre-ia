'use strict';
/* Montaje: el video final es una lista de tramos del original [a, b) en cuadros, en orden (se pueden borrar,
   repetir, agregar y dar vuelta). Un tramo puede tener "rev" (se ve al revés) y "trans" (su transición de entrada;
   si no tiene, usa la general). La línea de tiempo muestra el montaje con zoom; arriba, la tira del original. */
const REGLA = 18;  // alto (px) de la regla de tiempo arriba del montaje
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
  const s = segs()[i], d = p - P[i];
  return { i, f: s.rev ? Math.max(s.a, s.b - 1 - d) : s.a + d };
}
// posición en el montaje de un cuadro de la fuente dentro del tramo i (los tramos al revés van de b hacia a)
function progDeFuente(i, f) { const s = segs()[i], P0 = inicios()[i]; return s.rev ? P0 + (s.b - 1 - f) : P0 + (f - s.a); }
function progActual() {
  if (RP.activo) return RP.p;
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
  // al revés: +0.6 compensa el 0.3 de cuadro con que se posiciona el video (así el cuadro entero no cambia)
  MJ.ultimoP = P[i] + clamp(s.rev ? s.b - 1 - f + 0.6 : f - s.a, 0, s.b - s.a - 1e-3);
  return MJ.ultimoP;
}
function fueraDelMontaje() { const f = video.currentTime * S.fps; return segs().length > 0 && !segs().some((x) => f >= x.a - 0.5 && f < x.b + 0.5); }
function irAProg(p) {
  if (!segs().length) return;
  if (RP.activo) { RP.activo = false; botonesPlay(); }
  const r = progAFuente(p);
  MJ.seg = r.i;
  MJ.ultimoP = clamp(Math.floor(p), 0, Math.max(0, largoProg() - 1));
  video.currentTime = (Math.floor(r.f) + 0.3) / S.fps;
  asegurarVisible(MJ.ultimoP);
}
function pasoProg(d) { irAProg(clamp(Math.floor(progActual()) + d, 0, largoProg() - 1)); }
function limitesProg() {
  const out = new Set([0]), P = inicios();
  segs().forEach((s, i) => { out.add(P[i]); for (const c of S.cortes) if (c > s.a && c < s.b) out.add(s.rev ? P[i] + s.b - c : P[i] + c - s.a); });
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

/* Reproducción: hacia adelante el video corre solo y salta de un tramo al siguiente con la curva de velocidad.
   Hacia atrás, y en los tramos al revés, se avanza "a mano": cada cuadro de pantalla se pide el cuadro que toca. */
const RP = { activo: false, dir: 1, p: 0, t: 0 };
function reproduciendo() { return !video.paused || RP.activo; }
function botonesPlay() {
  const adelante = !video.paused || (RP.activo && RP.dir > 0), atras = RP.activo && RP.dir < 0;
  $('#btnPlay').textContent = adelante ? '⏸' : '▶︎';
  $('#btnReversa').textContent = atras ? '⏸' : '◀︎';
}
function reproducir(dir) {
  if (!segs().length) { if (dir > 0) video.play(); return; }
  let p = progActual();
  const L = largoProg();
  if (dir > 0 && p >= L - 1.5) p = 0;            // al final: vuelve a empezar
  if (dir < 0 && p <= 0.5) p = L - 1;            // al principio: arranca desde el final
  const r = progAFuente(p);
  MJ.seg = r.i;
  if (dir > 0 && !segs()[r.i].rev) {
    RP.activo = false;
    if (Math.abs(p - progActual()) > 1) video.currentTime = (Math.floor(r.f) + 0.3) / S.fps;
    video.play();
  } else {
    video.pause();
    Object.assign(RP, { activo: true, dir, p, t: performance.now() });
  }
  botonesPlay();
}
function detener() { RP.activo = false; video.pause(); botonesPlay(); }
function pasoManual() {
  const ahora = performance.now(), dt = Math.min(0.1, (ahora - RP.t) / 1000);
  RP.t = ahora;
  const v = window.velEn ? clamp(velEn(RP.p / S.fps), 0.0625, 4) : 1;
  const L = largoProg();
  RP.p += RP.dir * dt * S.fps * v;
  if (RP.p <= 0 || RP.p >= L - 1) { RP.p = clamp(RP.p, 0, L - 1); detener(); }
  const r = progAFuente(RP.p);
  MJ.seg = r.i;
  MJ.ultimoP = RP.p;
  if (RP.activo && RP.dir > 0 && !segs()[r.i].rev) {
    // salió del tramo al revés: sigue el video solo
    RP.activo = false;
    video.currentTime = (r.f + 0.3) / S.fps;
    video.play();
    botonesPlay();
    return;
  }
  if (!video.seeking) video.currentTime = (Math.floor(r.f) + 0.3) / S.fps;
  if (RP.p > MJ.v1 || RP.p < MJ.v0) { const w = MJ.v1 - MJ.v0; MJ.v0 = clamp(RP.p - w * (RP.dir > 0 ? 0.1 : 0.9), 0, Math.max(0, L - w)); MJ.v1 = MJ.v0 + w; }
}
function avanceMontaje() {
  if (!segs().length) return;
  const f = video.currentTime * S.fps;
  let s = segs()[MJ.seg];
  if (!s || f < s.a - 2 || f > s.b + 2) {
    const k = segs().findIndex((x) => !x.rev && f >= x.a - 0.5 && f < x.b);
    if (k >= 0) { MJ.seg = k; s = segs()[k]; }
  }
  if (s && f >= s.b - 0.6) {
    if (MJ.seg < segs().length - 1) {
      MJ.seg++;
      const sig = segs()[MJ.seg];
      if (sig.rev) {
        video.pause();
        Object.assign(RP, { activo: true, dir: 1, p: inicios()[MJ.seg], t: performance.now() });
        botonesPlay();
        return;
      }
      video.currentTime = (sig.a + 0.3) / S.fps;
    } else video.pause();
  }
  if (window.velEn) { const pr = clamp(velEn(progActual() / S.fps), 0.0625, 4); if (Math.abs(video.playbackRate - pr) > 0.01) video.playbackRate = pr; }
  const p = progActual();
  if (p > MJ.v1 || p < MJ.v0) { const w = MJ.v1 - MJ.v0; MJ.v0 = clamp(p - w * 0.1, 0, Math.max(0, largoProg() - w)); MJ.v1 = MJ.v0 + w; }
}

// texto de la regla: segundos ("12 s", "1.5 s") y minutos desde 1 minuto ("1:05")
function segundos(t, paso) {
  t = Math.round(t * 1000) / 1000;
  if (t >= 60) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + (paso < 1 ? s.toFixed(2) : Math.round(s)); }
  return (paso < 1 ? +t.toFixed(2) : Math.round(t)) + ' s';
}

// ---------------------------------------------------------------- zoom y vista
function anchoMin() { return Math.min(Math.max(1, largoProg()), Math.max(12, Math.round(S.fps * 0.5))); }
function vistaValida() {
  const L = Math.max(1, largoProg());
  let w = clamp(MJ.v1 - MJ.v0, anchoMin(), L);
  MJ.v0 = clamp(MJ.v0, 0, L - w);
  MJ.v1 = MJ.v0 + w;
  const r = $('#rngZoomTl');
  if (r && document.activeElement !== r) {
    const k = Math.log(L / w) / Math.max(1e-9, Math.log(L / anchoMin()));
    r.value = Math.round(clamp(k, 0, 1) * 100);
  }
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
  // regla de tiempo (arrastrar acá mueve el cursor)
  c.fillStyle = '#12161c';
  c.fillRect(0, 0, w, REGLA * dpr);
  const seg = (MJ.v1 - MJ.v0) / fps;
  const pasos = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const paso = pasos.find((s) => (s / seg) * w >= 70 * dpr) || 600;
  const sub = paso >= 1 && paso <= 2 ? 4 : 5;  // marcas chicas entre los números
  c.font = 10 * dpr + 'px system-ui';
  c.fillStyle = '#3a4250';
  for (let t = Math.floor(MJ.v0 / fps / (paso / sub)) * (paso / sub); t <= MJ.v1 / fps; t += paso / sub) c.fillRect(X(t * fps), 0, dpr, 3 * dpr);
  c.fillStyle = '#8a93a3';
  for (let t = Math.ceil(MJ.v0 / fps / paso - 1e-9) * paso; t <= MJ.v1 / fps + 1e-9; t += paso) {
    const x = X(t * fps);
    c.fillRect(x, 0, dpr, 7 * dpr);
    c.fillText(segundos(t, paso), x + 3 * dpr, 14 * dpr);
  }
  const y0 = (REGLA + 3) * dpr, y1 = h - 4 * dpr;
  const cur = cuadroActual(), siCur = tomaDe(cur);
  // tramos con sus tomas
  segs().forEach((s, i) => {
    const xa = X(P[i]), xb = X(P[i + 1]);
    if (xb < 0 || xa > w) return;
    for (let k = tomaDe(s.a); k < S.cortes.length - 1 && S.cortes[k] < s.b; k++) {
      const a = Math.max(s.a, S.cortes[k]), b = Math.min(s.b, S.cortes[k + 1]);
      const x0 = s.rev ? X(P[i] + s.b - b) : X(P[i] + a - s.a), x1 = s.rev ? X(P[i] + s.b - a) : X(P[i] + b - s.a);
      c.fillStyle = k === siCur ? '#2d4a63' : (k % 2 ? '#222b36' : '#1b232d');
      c.fillRect(x0, y0, Math.max(1, x1 - x0), y1 - y0);
      const conf = (S.ed.tomas || {})[k] || {};
      if (conf.modo && conf.modo !== 'auto') { c.fillStyle = '#3ddc97'; c.fillRect(x0, y1 - 3 * dpr, x1 - x0, 3 * dpr); }
      if (S.ed.color && S.ed.color.tomas && S.ed.color.tomas[k]) { c.fillStyle = '#c792ea'; c.fillRect(x0, y0, x1 - x0, 3 * dpr); }
      if (x1 - x0 > 24 * dpr) { c.fillStyle = '#9aa3b2'; c.fillText('T' + (k + 1), x0 + 4 * dpr, y0 + 13 * dpr); }
      if (a === S.cortes[k] && a !== s.a) { c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(s.rev ? x1 : x0, y0, dpr, y1 - y0); }
    }
    if (s.rev) {
      // tramo al revés: rayado naranja suave y la marca ⇄
      c.save();
      c.beginPath(); c.rect(xa, y0, xb - xa, y1 - y0); c.clip();
      c.strokeStyle = 'rgba(240,163,94,0.22)'; c.lineWidth = 2 * dpr;
      for (let x = xa - (y1 - y0); x < xb; x += 9 * dpr) { c.beginPath(); c.moveTo(x, y1); c.lineTo(x + (y1 - y0), y0); c.stroke(); }
      c.restore();
      c.fillStyle = '#f0a35e';
      if (xb - xa > 18 * dpr) c.fillText('⇄', xa + 4 * dpr, y1 - 6 * dpr);
    }
    // duración del tramo
    if (segs().length > 1 && xb - xa > 46 * dpr) {
      const txt = ((s.b - s.a) / fps).toFixed(2) + ' s';
      c.fillStyle = 'rgba(15,17,21,0.75)';
      const tw = c.measureText(txt).width;
      c.fillRect(xb - tw - 9 * dpr, y0 + 3 * dpr, tw + 6 * dpr, 13 * dpr);
      c.fillStyle = '#d5dbe4';
      c.fillText(txt, xb - tw - 6 * dpr, y0 + 13 * dpr);
    }
    // límite entre tramos del montaje
    if (i > 0) { c.fillStyle = '#0f1115'; c.fillRect(xa - dpr, y0 - 2 * dpr, 2 * dpr, y1 - y0 + 4 * dpr); c.fillStyle = '#ff6b6b'; c.fillRect(xa - dpr, y0 - 2 * dpr, 2 * dpr, 4 * dpr); }
    if (!s.rev && s.a !== (i > 0 ? segs()[i - 1].b : 0) && xb - xa > 60 * dpr) { c.fillStyle = '#6f7888'; c.fillText(T('desde ' + fmt(s.a / fps)), xa + 4 * dpr, y1 - 6 * dpr); }
    // marcas: cambio de sujeto (arriba) y recuadro corregido (abajo)
    for (const [lista, col, arriba] of [[S.ed.cambios || [], '#3ddc97', true], [S.ed.anclas || [], '#45c8ff', false]]) {
      for (const m of lista) {
        const f = m.t * fps;
        if (f < s.a || f >= s.b) continue;
        const x = X(progDeFuente(i, f));
        c.fillStyle = col;
        c.beginPath();
        if (arriba) { c.moveTo(x, y0 + 7 * dpr); c.lineTo(x - 4 * dpr, y0); c.lineTo(x + 4 * dpr, y0); }
        else { c.moveTo(x, y1 - 7 * dpr); c.lineTo(x - 4 * dpr, y1); c.lineTo(x + 4 * dpr, y1); }
        c.fill();
      }
    }
  });
  // transiciones en las uniones: banda del ancho de la transición y un rombo para abrir el cuadro de transiciones
  for (let j = 1; j < segs().length; j++) {
    const xj = X(P[j]);
    if (xj < -40 * dpr || xj > w + 40 * dpr) continue;
    const t = transEfectiva(j), ym = (y0 + y1) / 2;
    if (t.tipo !== 'corte') {
      const half = Math.min(t.dur * fps / 2, (segs()[j - 1].b - segs()[j - 1].a) / 2, (segs()[j].b - segs()[j].a) / 2);
      const xa = X(P[j] - half), xb = X(P[j] + half);
      c.fillStyle = COLOR_TRANS[t.tipo];
      c.beginPath(); c.moveTo(xa, ym - 7 * dpr); c.lineTo(xj, ym); c.lineTo(xa, ym + 7 * dpr); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(xb, ym - 7 * dpr); c.lineTo(xj, ym); c.lineTo(xb, ym + 7 * dpr); c.closePath(); c.fill();
    }
    const propia = !!segs()[j].trans;
    c.fillStyle = propia ? '#ffd166' : '#0f1115';
    c.strokeStyle = propia ? '#ffd166' : '#ff6b6b'; c.lineWidth = 1.5 * dpr;
    c.beginPath(); c.moveTo(xj, y0 + 1 * dpr); c.lineTo(xj + 5 * dpr, y0 + 7 * dpr); c.lineTo(xj, y0 + 13 * dpr); c.lineTo(xj - 5 * dpr, y0 + 7 * dpr); c.closePath();
    c.fill(); c.stroke();
  }
  // selección: relleno, bordes y asas para estirarla
  if (MJ.sel) {
    const xa = X(MJ.sel.p0), xb = X(MJ.sel.p1);
    c.fillStyle = 'rgba(255,209,102,0.28)';
    c.fillRect(xa, y0, Math.max(2, xb - xa), y1 - y0);
    c.strokeStyle = '#ffd166'; c.lineWidth = 2 * dpr;
    c.strokeRect(xa, y0 + dpr, Math.max(2, xb - xa), y1 - y0 - 2 * dpr);
    c.fillStyle = '#ffd166';
    for (const x of [xa, xb]) { c.fillRect(x - 3 * dpr, (y0 + y1) / 2 - 9 * dpr, 6 * dpr, 18 * dpr); }
  }
  // cursor de reproducción con su manija en la regla
  const xc = X(progActual());
  c.fillStyle = '#fff';
  c.fillRect(xc - dpr, REGLA * dpr - 2 * dpr, 2 * dpr, h);
  c.beginPath(); c.moveTo(xc - 6 * dpr, 0); c.lineTo(xc + 6 * dpr, 0); c.lineTo(xc + 6 * dpr, 8 * dpr); c.lineTo(xc, 15 * dpr); c.lineTo(xc - 6 * dpr, 8 * dpr); c.fill();
  dibujarTira();
  dibujarGeneral();
  if (window.dibujarVelocidad) dibujarVelocidad();
  etiquetaSel();
  ubicarAcciones();
}

function ubicarAcciones() {
  const box = $('#accionesSel');
  $('#pistaSel').hidden = !!MJ.sel;
  if (!MJ.sel || MJ.drag) { box.hidden = true; return; }
  box.hidden = false;
  const fps = S.fps;
  $('#lblSelMini').textContent = ((MJ.sel.p1 - MJ.sel.p0) / fps).toFixed(2) + ' s';
  const rc = tl.getBoundingClientRect(), w = rc.width;
  const xm = (xDeP(MJ.sel.p0, w) + xDeP(MJ.sel.p1, w)) / 2;
  const bw = box.offsetWidth || 260;
  box.style.left = clamp(xm - bw / 2, 0, Math.max(0, w - bw)) + 'px';
}

/* Vista general: todo el montaje chiquito con un recuadro de lo que se ve (barra de desplazamiento y zoom). */
const vg = $('#vistaGeneral');
function dibujarGeneral() {
  ajustarCanvas(vg);
  const c = vg.getContext('2d'), w = vg.width, h = vg.height, dpr = window.devicePixelRatio || 1;
  const L = Math.max(1, largoProg()), P = inicios(), X = (p) => (p / L) * w;
  c.clearRect(0, 0, w, h);
  segs().forEach((s, i) => {
    for (let k = tomaDe(s.a); k < S.cortes.length - 1 && S.cortes[k] < s.b; k++) {
      const a = Math.max(s.a, S.cortes[k]), b = Math.min(s.b, S.cortes[k + 1]);
      c.fillStyle = k % 2 ? '#26303c' : '#1f2731';
      c.fillRect(X(P[i] + a - s.a), 3 * dpr, Math.max(1, X(P[i] + b - s.a) - X(P[i] + a - s.a)), h - 6 * dpr);
    }
    if (i > 0) { c.fillStyle = '#ff6b6b'; c.fillRect(X(P[i]) - dpr / 2, 3 * dpr, dpr, h - 6 * dpr); }
  });
  if (MJ.sel) { c.fillStyle = 'rgba(255,209,102,0.5)'; c.fillRect(X(MJ.sel.p0), 3 * dpr, Math.max(2, X(MJ.sel.p1) - X(MJ.sel.p0)), h - 6 * dpr); }
  const xa = X(MJ.v0), xb = X(MJ.v1);
  c.fillStyle = 'rgba(0,0,0,0.45)';
  c.fillRect(0, 0, xa, h); c.fillRect(xb, 0, w - xb, h);
  c.strokeStyle = '#45c8ff'; c.lineWidth = 2 * dpr;
  c.strokeRect(xa + dpr, dpr, Math.max(4 * dpr, xb - xa - 2 * dpr), h - 2 * dpr);
  c.fillStyle = '#45c8ff';
  c.fillRect(xa, 0, 4 * dpr, h); c.fillRect(xb - 4 * dpr, 0, 4 * dpr, h);
  c.fillStyle = '#fff';
  c.fillRect(X(progActual()) - dpr / 2, 0, dpr, h);
}

function dibujarTira() {
  if ($('#panelOriginal').hidden) return;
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
  if (MJ.sel) t += ` · selección ${fmt(MJ.sel.p0 / fps)} → ${fmt(MJ.sel.p1 / fps)}`;
  if (MJ.porta) t += ' · copiado ' + (MJ.porta.largo / fps).toFixed(2) + ' s (Pegar lo pone en el cursor)';
  t += ' — Regla de arriba: mover el cursor · Clic en el video: seleccionar la toma · Arrastrar: seleccionar un tramo · Ctrl + rueda: zoom · Rueda: desplazar';
  $('#lblSel').textContent = t;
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
    if (b <= a) return;
    const x = s.rev ? { a: s.b - (b - P[i]), b: s.b - (a - P[i]), rev: true } : { a: s.a + (a - P[i]), b: s.a + (b - P[i]) };
    if (a === P[i] && s.trans) x.trans = s.trans;  // la transición de entrada va con el comienzo del tramo
    out.push(x);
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
  S.ed.montaje = piezas(0, p).concat(nuevas.map((x) => Object.assign({}, x)), piezas(p, L));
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
  const s = segs()[i];
  if (s.rev) {
    const c = s.b - (p - P[i]);
    S.ed.montaje.splice(i, 1, Object.assign({ a: c, b: s.b, rev: true }, s.trans ? { trans: s.trans } : {}), { a: s.a, b: c, rev: true });
  } else {
    const c = s.a + (p - P[i]);
    S.ed.montaje.splice(i, 1, Object.assign({ a: s.a, b: c }, s.trans ? { trans: s.trans } : {}), { a: c, b: s.b });
  }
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
/* Dar vuelta: la selección (o todo el montaje) se reproduce al revés. Se invierte el orden de los pedazos y cada uno
   pasa a ir al revés; las transiciones de las uniones de adentro y los puntos de velocidad quedan espejados. */
function darVuelta() {
  const L = largoProg();
  const r = selRedondeada() || { p0: 0, p1: L };
  historial();
  const pz = piezas(r.p0, r.p1), m = pz.length;
  const trans = pz.map((x) => x.trans || null);  // piezas() solo deja la transición en el comienzo de cada tramo
  const vuelta = [];
  for (let k = m - 1; k >= 0; k--) {
    const x = { a: pz[k].a, b: pz[k].b };
    if (!pz[k].rev) x.rev = true;
    const t = k === m - 1 ? trans[0] : trans[k + 1];
    if (t) x.trans = t;
    vuelta.push(x);
  }
  S.ed.montaje = piezas(0, r.p0).concat(vuelta, piezas(r.p1, L));
  const t0 = r.p0 / S.fps, t1 = r.p1 / S.fps;
  velCfg().puntos = velPuntos().map((q) => (q.t >= t0 && q.t <= t1 ? { t: +(t0 + t1 - q.t).toFixed(3), v: q.v } : q)).sort((a, b) => a.t - b.t);
  MJ.sel = (r.p0 === 0 && r.p1 === L) ? null : { p0: r.p0, p1: r.p1 };
  despues(MJ.todo);
  irAProg(r.p0);
  toast(r.p0 === 0 && r.p1 === L ? 'Todo el clip va al revés (tocá de nuevo para volver)' : 'La selección va al revés');
}
function deshacer() { if (!MJ.hist.length) return; MJ.fut.push(foto()); aplicarFoto(MJ.hist.pop()); toast('Deshecho'); }
function rehacer() { if (!MJ.fut.length) return; MJ.hist.push(foto()); aplicarFoto(MJ.fut.pop()); toast('Rehecho'); }

// ---------------------------------------------------------------- mouse sobre el montaje
/* Regla de arriba (o cerca del cursor): mover el cursor. Abajo: clic = seleccionar la toma/tramo, arrastrar = seleccionar
   un rango, arrastrar las asas amarillas = ajustar la selección. Los bordes se pegan a cortes y al cursor. */
function zonaDe(e) {
  const rc = tl.getBoundingClientRect(), x = e.clientX - rc.left, y = e.clientY - rc.top, w = rc.width;
  const xc = xDeP(progActual(), w);
  if (y <= REGLA + 2) return { tipo: 'cursor' };
  // el rombo de cada unión (aunque el cursor esté justo ahí) abre el cuadro de transiciones
  const P = inicios();
  for (let j = 1; j < segs().length; j++) if (Math.abs(x - xDeP(P[j], w)) <= 6 && y <= REGLA + 22) return { tipo: 'clip', union: j };
  if (Math.abs(x - xc) <= 5) return { tipo: 'cursor' };
  if (MJ.sel) {
    const xa = xDeP(MJ.sel.p0, w), xb = xDeP(MJ.sel.p1, w);
    if (Math.abs(x - xa) <= 7) return { tipo: 'borde', lado: 0 };
    if (Math.abs(x - xb) <= 7) return { tipo: 'borde', lado: 1 };
  }
  return { tipo: 'clip' };
}
function imanar(p, e) {
  const w = tl.getBoundingClientRect().width, tol = (8 / w) * (MJ.v1 - MJ.v0);
  let best = p, bd = tol;
  for (const c of limitesProg().concat([Math.round(progActual())])) { const d = Math.abs(c - p); if (d < bd) { bd = d; best = c; } }
  return e && e.altKey ? Math.round(p) : Math.round(best);
}
function autoDesplazar(e) {
  const rc = tl.getBoundingClientRect(), x = e.clientX - rc.left, w = rc.width, ancho = MJ.v1 - MJ.v0;
  let d = 0;
  if (x < 24) d = -(24 - x) / w * ancho * 0.5;
  else if (x > w - 24) d = (x - (w - 24)) / w * ancho * 0.5;
  if (d) { MJ.v0 += d; MJ.v1 += d; vistaValida(); }
}
tl.addEventListener('pointermove', (e) => {
  if (!S.ana || MJ.drag) return;
  const z = zonaDe(e);
  tl.style.cursor = z.tipo === 'cursor' ? 'ew-resize' : z.tipo === 'borde' ? 'col-resize' : 'pointer';
  tl.title = z.union ? T('Transición de esta unión: tocá para elegirla') : '';
});
tl.addEventListener('pointerdown', (e) => {
  if (!S.ana) return;
  tl.setPointerCapture(e.pointerId);
  video.pause();
  const z = zonaDe(e), p = pDeEvento(e, tl);
  MJ.drag = { tipo: z.tipo, lado: z.lado, union: z.union, p0: p, x0: e.clientX, mov: false };
  if (z.tipo === 'cursor') irAProg(Math.floor(p));
  dibujarTimeline();
});
tl.addEventListener('pointermove', (e) => {
  const d = MJ.drag;
  if (!d) return;
  if (!d.mov && Math.abs(e.clientX - d.x0) < 4 && d.tipo !== 'cursor') return;
  d.mov = true;
  autoDesplazar(e);
  const p = pDeEvento(e, tl);
  if (d.tipo === 'cursor') { irAProg(Math.floor(clamp(p, 0, largoProg() - 1))); }
  else if (d.tipo === 'borde') {
    const q = imanar(p, e);
    if (d.lado === 0) MJ.sel.p0 = Math.min(q, MJ.sel.p1 - 1); else MJ.sel.p1 = Math.max(q, MJ.sel.p0 + 1);
  } else {
    const a = imanar(d.p0, e), q = imanar(p, e);
    MJ.sel = q === a ? null : { p0: Math.min(a, q), p1: Math.max(a, q) };
  }
  dibujarTimeline();
});
tl.addEventListener('pointerup', (e) => {
  const d = MJ.drag;
  MJ.drag = null;
  if (!d) return;
  if (d.tipo === 'clip' && !d.mov && d.union) { abrirCuadroTrans(d.union, e.clientX); dibujarTimeline(); return; }
  if (d.tipo === 'clip' && !d.mov) {
    // clic: selecciona la toma (o el pedazo entre cortes) y deja el cursor ahí
    const p = pDeEvento(e, tl);
    const t = tramoEn(p);
    MJ.sel = (MJ.sel && MJ.sel.p0 === t.p0 && MJ.sel.p1 === t.p1) ? null : t;
    irAProg(Math.floor(clamp(p, 0, largoProg() - 1)));
  }
  dibujarTimeline();
});
function ruedaZoom(e, cv) {
  if (!S.ana) return;
  e.preventDefault();
  const w = MJ.v1 - MJ.v0;
  if (e.ctrlKey || e.metaKey) { zoom(Math.exp(e.deltaY * 0.002), pDeEvento(e, cv)); return; }
  const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  MJ.v0 += (d / cv.getBoundingClientRect().width) * w;
  MJ.v1 = MJ.v0 + w;
  vistaValida();
  dibujarTimeline();
}
tl.addEventListener('wheel', (e) => ruedaZoom(e, tl), { passive: false });
$('#curvaVel').addEventListener('wheel', (e) => ruedaZoom(e, $('#curvaVel')), { passive: false });

// vista general: arrastrar el recuadro = desplazar; sus bordes = zoom; clic afuera = ir ahí
vg.addEventListener('pointerdown', (e) => {
  if (!S.ana) return;
  vg.setPointerCapture(e.pointerId);
  const rc = vg.getBoundingClientRect(), L = Math.max(1, largoProg()), x = e.clientX - rc.left;
  const xa = (MJ.v0 / L) * rc.width, xb = (MJ.v1 / L) * rc.width;
  let modo = 'mover';
  if (Math.abs(x - xa) <= 7) modo = 'izq';
  else if (Math.abs(x - xb) <= 7) modo = 'der';
  else if (x < xa || x > xb) { const ancho = MJ.v1 - MJ.v0, c = (x / rc.width) * L; MJ.v0 = c - ancho / 2; MJ.v1 = c + ancho / 2; vistaValida(); }
  MJ.dragV = { modo, x0: e.clientX, v0: MJ.v0, v1: MJ.v1 };
  vg.style.cursor = modo === 'mover' ? 'grabbing' : 'ew-resize';
  dibujarTimeline();
});
vg.addEventListener('pointermove', (e) => {
  const rc = vg.getBoundingClientRect(), L = Math.max(1, largoProg());
  const d = MJ.dragV;
  if (!d) {
    const x = e.clientX - rc.left, xa = (MJ.v0 / L) * rc.width, xb = (MJ.v1 / L) * rc.width;
    vg.style.cursor = (Math.abs(x - xa) <= 7 || Math.abs(x - xb) <= 7) ? 'ew-resize' : 'grab';
    return;
  }
  const dp = ((e.clientX - d.x0) / rc.width) * L;
  if (d.modo === 'mover') { MJ.v0 = d.v0 + dp; MJ.v1 = d.v1 + dp; }
  else if (d.modo === 'izq') { MJ.v0 = Math.min(d.v0 + dp, d.v1 - anchoMin()); MJ.v1 = d.v1; }
  else { MJ.v1 = Math.max(d.v1 + dp, d.v0 + anchoMin()); MJ.v0 = d.v0; }
  vistaValida();
  dibujarTimeline();
});
vg.addEventListener('pointerup', () => { MJ.dragV = null; vg.style.cursor = 'grab'; });
vg.addEventListener('wheel', (e) => { e.preventDefault(); const rc = vg.getBoundingClientRect(); zoom(Math.exp(e.deltaY * 0.002), ((e.clientX - rc.left) / rc.width) * largoProg()); }, { passive: false });
$('#rngZoomTl').addEventListener('input', (e) => {
  const L = Math.max(1, largoProg()), k = Number(e.target.value) / 100;
  const nw = L * Math.pow(anchoMin() / L, k);
  const c = (MJ.v0 <= progActual() && progActual() <= MJ.v1) ? progActual() : (MJ.v0 + MJ.v1) / 2;
  const u = (c - MJ.v0) / Math.max(1e-9, MJ.v1 - MJ.v0);
  MJ.v0 = c - u * nw; MJ.v1 = MJ.v0 + nw;
  vistaValida();
  dibujarTimeline();
});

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
$('#btnReversaSel').onclick = darVuelta;
$('#btnDarVuelta').onclick = darVuelta;
$('#btnBorrarSel').onclick = borrarSeleccion;
$('#btnCopiar').onclick = copiar;
$('#btnPegar').onclick = pegar;
$('#btnDuplicar').onclick = duplicar;
$('#btnQuitarSel').onclick = () => { MJ.sel = null; dibujarTimeline(); };
$('#btnDeshacer').onclick = deshacer;
$('#btnRehacer').onclick = rehacer;
$('#btnZoomAjustar').onclick = ajustarVista;
$('#btnMostrarOriginal').onclick = () => { $('#panelOriginal').hidden = !$('#panelOriginal').hidden; dibujarTimeline(); };
$('#btnCerrarOriginal').onclick = () => { $('#panelOriginal').hidden = true; MJ.selF = null; dibujarTimeline(); };
$('#btnAgregar').onclick = () => {
  if (!MJ.selF) return;
  insertar(puntoInsercion(), [{ a: MJ.selF.a, b: MJ.selF.b }], []);
  toast('Tramo del original agregado en el cursor (queda seleccionado)');
  MJ.selF = null;
  $('#panelOriginal').hidden = true;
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
  if (k === 'j' || k === 'J') { e.preventDefault(); if (RP.activo && RP.dir < 0) detener(); else reproducir(-1); return true; }
  if (k === 'k' || k === 'K') { e.preventDefault(); detener(); return true; }
  if (k === 'l' || k === 'L') { e.preventDefault(); if (!video.paused || (RP.activo && RP.dir > 0)) detener(); else reproducir(1); return true; }
  if (k === 'r' || k === 'R') { e.preventDefault(); darVuelta(); return true; }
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
  S.ed.montaje = S.ed.montaje.map((x) => {
    const y = { a: clamp(Math.round(x.a), 0, n), b: clamp(Math.round(x.b), 0, n) };
    if (x.rev) y.rev = true;
    if (x.trans && x.trans.tipo) y.trans = { tipo: x.trans.tipo, dur: +x.trans.dur || 0.5 };
    return y;
  }).filter((x) => x.b > x.a);
  if (!S.ed.montaje.length) S.ed.montaje = [{ a: 0, b: n }];
  Object.assign(MJ, { sel: null, selF: null, hist: [], fut: [], seg: 0, ultimoP: 0 });
  RP.activo = false;
  cerrarCuadroTrans();
  ajustarVista();
}
window.addEventListener('resize', () => { if (S.ana) dibujarTimeline(); });
document.addEventListener('idioma', () => { if (S.ana) dibujarTimeline(); });

// ---------------------------------------------------------------- cuadro de transiciones
/* Cada unión puede tener su transición (se guarda en el tramo que entra); si no, usa la general de la barra.
   El cuadro se abre tocando el rombo de una unión, o con el botón de la barra para la general. */
const COLOR_TRANS = { fundido: 'rgba(69,200,255,0.75)', negro: 'rgba(0,0,0,0.85)', blanco: 'rgba(255,255,255,0.85)', barrido: 'rgba(255,209,102,0.8)' };
const CT = { union: null };
function transEfectiva(j) {
  const s = segs()[j];
  if (s && s.trans) return { tipo: s.trans.tipo, dur: +s.trans.dur || 0.5 };
  return transActual();
}
function abrirCuadroTrans(j, clientX) {
  CT.union = j;
  const box = $('#cuadroTrans');
  box.hidden = false;
  $('#ctUnion').textContent = j ? T('unión') + ' ' + j + ' · ' + fmt(inicios()[j] / S.fps) : T('general (todas las uniones)');
  $('#ctGeneral').hidden = !j;
  mostrarCuadroTrans();
  const rc = $('#cajaTl').getBoundingClientRect(), bw = box.offsetWidth || 360;
  box.style.left = clamp((clientX ?? rc.left + rc.width / 2) - rc.left - bw / 2, 0, Math.max(0, rc.width - bw)) + 'px';
}
function cerrarCuadroTrans() { CT.union = null; $('#cuadroTrans').hidden = true; }
function mostrarCuadroTrans() {
  const t = CT.union ? transEfectiva(CT.union) : transActual();
  for (const b of document.querySelectorAll('#cuadroTrans .ct-grilla button')) b.classList.toggle('on', b.dataset.t === t.tipo);
  $('#ctDur').value = String(t.dur);
  $('#ctDurO').textContent = (+t.dur).toFixed(2) + ' s';
  $('#ctDur').disabled = t.tipo === 'corte';
  $('#ctPropia').textContent = CT.union ? (segs()[CT.union] && segs()[CT.union].trans ? T('Propia de esta unión') : T('Usa la general')) : '';
}
function ponerTrans(tipo, dur) {
  historial();
  if (CT.union) segs()[CT.union].trans = { tipo, dur };
  else { S.ed.transiciones = { tipo, dur }; mostrarTrans(); }
  guardar();
  mostrarCuadroTrans();
  dibujarTimeline();
}
for (const b of document.querySelectorAll('#cuadroTrans .ct-grilla button')) {
  b.onclick = () => ponerTrans(b.dataset.t, +$('#ctDur').value || 0.5);
}
$('#ctDur').oninput = () => { $('#ctDurO').textContent = (+$('#ctDur').value).toFixed(2) + ' s'; };
$('#ctDur').onchange = () => { const t = CT.union ? transEfectiva(CT.union) : transActual(); ponerTrans(t.tipo, +$('#ctDur').value); };
$('#ctTodas').onclick = () => {
  const t = CT.union ? transEfectiva(CT.union) : transActual();
  historial();
  S.ed.transiciones = { tipo: t.tipo, dur: t.dur };
  for (const x of segs()) delete x.trans;
  guardar(); mostrarTrans(); mostrarCuadroTrans(); dibujarTimeline();
  toast(T('Transición aplicada a todas las uniones'));
};
$('#ctGeneral').onclick = () => { if (!CT.union) return; historial(); delete segs()[CT.union].trans; guardar(); mostrarCuadroTrans(); dibujarTimeline(); };
$('#ctCerrar').onclick = cerrarCuadroTrans;
$('#btnCuadroTrans').onclick = (e) => abrirCuadroTrans(null, e.clientX);
