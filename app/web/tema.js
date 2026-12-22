'use strict';
/* Apariencia de la interfaz: fondo oscuro o claro y color de acento (verde, celeste, azul, violeta, rosa, naranja o ámbar).
   La elección se guarda en el servidor (preferencias.json, vale también desde el iPad) y en el navegador, para que la
   página arranque ya con los colores elegidos (el <head> de index.html los aplica antes de dibujar nada).
   Los colores salen de variables CSS (style.css y tema.css). Los gráficos en canvas leen los suyos de COL. */
const TEMA_ACENTOS = [
  ['verde', '#3ddc97', 'Verde'], ['cian', '#38bdf8', 'Celeste'], ['azul', '#7c9bff', 'Azul'], ['violeta', '#b794ff', 'Violeta'],
  ['rosa', '#ff7eb0', 'Rosa'], ['naranja', '#ffa24c', 'Naranja'], ['ambar', '#f5c84c', 'Ámbar'],
];

// colores del tema para lo que se dibuja en canvas (se actualizan al cambiar el tema)
const COL = {};
function hexRgb(h) {
  h = String(h || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [255, 255, 255];
}
function rgbHex(r) { return '#' + r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join(''); }
function mezclarColor(a, b, t) { const x = hexRgb(a), y = hexRgb(b); return rgbHex(x.map((v, i) => v + (y[i] - v) * t)); }
function rgbaDe(hex, a) { const [r, g, b] = hexRgb(hex); return `rgba(${r},${g},${b},${a})`; }

function leerTema() {
  const cs = getComputedStyle(document.documentElement);
  for (const [k, n] of [['acento', '--acento'], ['acento2', '--acento2'], ['cian', '--cian'], ['txt', '--txt'], ['sub', '--sub'],
    ['bg', '--bg'], ['bg2', '--bg2'], ['bg3', '--bg3'], ['borde', '--borde'], ['peligro', '--peligro'], ['amarillo', '--amarillo'],
    ['pista1', '--pista1'], ['pista2', '--pista2'], ['pistaSel', '--pista-sel'], ['pista3', '--pista3'], ['pista4', '--pista4']]) {
    COL[k] = cs.getPropertyValue(n).trim();
  }
  COL.claro = document.documentElement.dataset.tema === 'claro';
  // el acento como texto o línea fina: sobre fondo claro se oscurece para que se lea
  COL.acentoTxt = COL.claro ? mezclarColor(COL.acento, '#000000', 0.38) : COL.acento;
  COL.linea = (a) => rgbaDe(COL.txt, a);         // rayas y grillas: blancas en oscuro, oscuras en claro
  COL.acentoA = (a) => rgbaDe(COL.acento, a);
  COL.velo = (a) => rgbaDe(COL.bg, a);
  COL.sobreAcento = '#06110c';
  // recuadro sobre el video: siempre un color vivo (celeste, o verde si el acento ya es celeste)
  COL.cianVivo = document.documentElement.dataset.acento === 'cian' ? '#3ddc97' : '#45c8ff';
}

const TEMA = (() => {
  const r = document.documentElement;
  let tema = r.dataset.tema === 'claro' ? 'claro' : 'oscuro';
  let acento = r.dataset.acento || 'verde';

  function aplicar(t, a, guardar = true) {
    tema = t === 'claro' ? 'claro' : 'oscuro';
    acento = TEMA_ACENTOS.some((x) => x[0] === a) ? a : 'verde';
    if (tema === 'claro') r.dataset.tema = 'claro'; else delete r.dataset.tema;
    if (acento !== 'verde') r.dataset.acento = acento; else delete r.dataset.acento;
    try { localStorage.setItem('tema', tema); localStorage.setItem('acento', acento); } catch (e) { /* nada */ }
    leerTema();
    marcar();
    // los gráficos (línea de tiempo, curva de velocidad, etc.) se vuelven a dibujar con los colores nuevos
    window.dispatchEvent(new Event('resize'));
    document.dispatchEvent(new CustomEvent('tema', { detail: { tema, acento } }));
    if (guardar) {
      fetch('/api/preferencias', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tema, acento }) }).catch(() => {});
    }
  }

  // ---- la ventanita del botón 🎨 de la barra
  let pop = null;
  function armar() {
    pop = document.createElement('div');
    pop.className = 'tema-pop';
    pop.id = 'popTema';
    pop.hidden = true;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Apariencia');
    pop.innerHTML =
      '<h4>Apariencia</h4>' +
      '<p class="sub">Fondo</p>' +
      '<div class="seg" id="segTema"><button data-t="oscuro">☾ Oscuro</button><button data-t="claro">☀ Claro</button></div>' +
      '<p class="sub">Color de acento</p>' +
      '<div class="tema-colores" id="temaColores">' +
      TEMA_ACENTOS.map(([k, c, n]) => `<button data-a="${k}" style="background:${c}" title="${n}" aria-label="${n}"></button>`).join('') +
      '</div>' +
      '<p class="sub mini">Se guarda en este equipo y vale también desde el iPad.</p>';
    document.body.appendChild(pop);
    for (const b of pop.querySelectorAll('#segTema button')) b.addEventListener('click', () => aplicar(b.dataset.t, acento));
    for (const b of pop.querySelectorAll('#temaColores button')) b.addEventListener('click', () => aplicar(tema, b.dataset.a));
    marcar();
  }
  function marcar() {
    if (!pop) return;
    for (const b of pop.querySelectorAll('#segTema button')) b.classList.toggle('on', b.dataset.t === tema);
    for (const b of pop.querySelectorAll('#temaColores button')) b.classList.toggle('on', b.dataset.a === acento);
  }
  function abrir(btn) {
    if (!pop) armar();
    if (!pop.hidden) { pop.hidden = true; return; }
    pop.hidden = false;
    const q = btn.getBoundingClientRect(), w = pop.offsetWidth;
    pop.style.top = Math.round(q.bottom + 6) + 'px';
    pop.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, q.right - w))) + 'px';
  }
  document.addEventListener('mousedown', (e) => {
    if (pop && !pop.hidden && !pop.contains(e.target) && !e.target.closest('#btnTema')) pop.hidden = true;
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pop && !pop.hidden) pop.hidden = true; });

  leerTema();
  const btn = document.getElementById('btnTema');
  if (btn) btn.addEventListener('click', () => abrir(btn));
  // la elección guardada en el servidor manda (vale para la PC y el iPad)
  fetch('/api/preferencias').then((x) => (x.ok ? x.json() : null)).then((p) => {
    if (p && p.tema && (p.tema !== tema || p.acento !== acento)) aplicar(p.tema, p.acento, false);
  }).catch(() => {});

  return { aplicar, get tema() { return tema; }, get acento() { return acento; } };
})();
