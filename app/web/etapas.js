'use strict';
/* Etapas del trabajo, en orden: Clips · Corrección · Encuadre · Deformación · Montaje · Color · Exportar.
   La barra está siempre arriba; cada etapa muestra solo sus controles. */
const ETAPAS = ['clips', 'correccion', 'encuadre', 'deforma', 'montaje', 'color', 'exportar'];
const ETAPA_TXT = {
  encuadre: ['Encuadre', 'Elegí el formato y a quién sigue el recuadro en cada toma.'],
  deforma: ['Deformación', 'Gran angular, perspectiva y puntos para acomodar la imagen a mano.'],
  color: ['Color', 'Balance, exposición, filtros y LUTs.'],
  exportar: ['Exportar', 'Calidad, resolución y render del video final.'],
};
function etapaActual() {
  if (!$('#vistaCorreccion').hidden) return 'correccion';
  if (!$('#vistaEditor').hidden) return document.body.dataset.etapa || 'encuadre';
  return 'clips';
}
function etapaPosible(e) { return e === 'clips' || (!!S.p && (e === 'correccion' || S.p.estado === 'listo')); }
function etapaCambiada(e) {  // puntito: esta etapa tiene algo hecho en este clip
  const d = S.ed;
  if (!d || !S.p || S.p.estado !== 'listo') return false;
  if (e === 'encuadre') return Object.keys(d.tomas || {}).length > 0 || (d.cambios || []).length > 0 || (d.anclas || []).length > 0;
  if (e === 'deforma') return !!(d.ojo && d.ojo.activo) || !!(d.malla && d.malla.activo && !mallaNeutra(mallaActual()));
  if (e === 'montaje') {
    const m = d.montaje, n = (S.p.info && S.p.info.cuadros) || 0;
    return !!((d.velocidad && d.velocidad.puntos || []).length || (m && (m.length > 1 || (m.length === 1 && (m[0].rev || m[0].b - m[0].a < n - 2)))));
  }
  if (e === 'color') { const g = (d.color && d.color.global) || {}; return ['exposicion', 'temperatura', 'tinte', 'sombras', 'luces'].some((k) => +g[k]) || (g.contraste != null && +g.contraste !== 1) || (g.saturacion != null && +g.saturacion !== 1) || !!g.lut; }
  return false;
}
function pintarEtapas() {
  const nav = $('#etapas'), act = etapaActual(), i = ETAPAS.indexOf(act);
  nav.hidden = !$('#vistaSecuencia').hidden || !S.p;
  for (const b of nav.querySelectorAll('[data-e]')) {
    const e = b.dataset.e, ok = etapaPosible(e);
    b.classList.toggle('on', e === act);
    if (e === act) { if (b.getAttribute('aria-current') !== 'step') { b.setAttribute('aria-current', 'step'); b.parentElement.scrollLeft = b.offsetLeft - b.parentElement.offsetLeft - (b.parentElement.clientWidth - b.offsetWidth) / 2; } } else b.removeAttribute('aria-current');
    b.disabled = !ok;
    b.classList.toggle('hecho', etapaCambiada(e));
  }
  $('#etAntes').disabled = i <= 0;
  $('#etSigue').disabled = i >= ETAPAS.length - 1 || !etapaPosible(ETAPAS[i + 1]);
  $('#etSigue').title = act === 'correccion' && S.p && S.p.estado !== 'listo' ? 'Primero tocá «Analizar video»' : '';
}
async function irEtapa(e) {
  if (!etapaPosible(e) || e === etapaActual()) return;
  video.pause();
  if (window.detener) detener();
  if (e === 'clips') { abrirBiblioteca(); return; }
  if (e === 'correccion') { await mostrarCorreccion(); return; }
  pestana(e);
  if ($('#vistaEditor').hidden) await abrir(S.p.id);
}
$('#etapas').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || b.disabled) return;
  const i = ETAPAS.indexOf(etapaActual());
  const e = b.id === 'etAntes' ? ETAPAS[i - 1] : b.id === 'etSigue' ? ETAPAS[i + 1] : b.dataset.e;
  irEtapa(e).catch((er) => toast(er.message, true));
});
{
  let p = 'encuadre';
  try { p = localStorage.getItem('reencuadre.pestana') || p; } catch (er) { /* sin almacenamiento */ }
  pestana(ETAPAS.indexOf(p) > 1 ? p : 'encuadre');
}
{
  const mo = new MutationObserver(pintarEtapas);
  for (const id of ['vistaInicio', 'vistaCorreccion', 'vistaEditor', 'vistaSecuencia']) mo.observe($('#' + id), { attributes: true, attributeFilter: ['hidden'] });
}

setInterval(pintarEtapas, 1000);
pintarEtapas();
