'use strict';
/* Actualizar desde la app: el servidor ve si hay versión nueva (version.json de la página de descargas); acá se
   muestra el botón, las novedades y, mientras se instala, una pantalla que espera a la versión nueva y recarga. */
const ACTU = { info: null, poll: null, version: null };

function notasActu(info) {
  const n = info && info.notas;
  if (!n) return [];
  const idioma = (typeof idiomaActual === 'function' ? idiomaActual() : document.documentElement.lang) === 'en' ? 'en' : 'es';
  return Array.isArray(n) ? n : (n[idioma] || n.es || []);
}
function pintarBotonActu() {
  const a = ACTU.info, b = $('#btnActualizar');
  b.hidden = !(a && a.hay);
  if (a && a.hay) b.textContent = '⬆ Actualizar a ' + a.ultima;
}
async function buscarActu(forzar) {
  try {
    ACTU.info = await api('/api/actualizacion' + (forzar ? '?buscar=1' : ''));
    pintarBotonActu();
    return ACTU.info;
  } catch (e) { return null; }
}
function abrirDlgActu() {
  const a = ACTU.info || {};
  $('#actTit').textContent = a.hay ? 'Retimorph ' + a.ultima + ' está disponible' : 'Retimorph ' + (a.actual || '');
  $('#actSub').textContent = a.hay ? 'Tenés la ' + a.actual + '. Novedades:' : (a.error ? 'No pude ver si hay versión nueva (¿sin internet?).' : 'Tenés la última versión.');
  $('#actNotas').innerHTML = notasActu(a).map((x) => '<li>' + esc(x) + '</li>').join('');
  $('#actProg').hidden = true;
  $('#actError').hidden = true;
  $('#actYa').hidden = !a.hay;
  $('#actYa').disabled = false;
  const manual = a.tipo === 'manual';
  $('#actPagina').hidden = !(a.hay && manual);
  $('#actPagina').href = a.pagina || '#';
  if (manual) $('#actYa').hidden = true;
  $('#actCerrar').textContent = a.hay ? 'Ahora no' : 'Cerrar';
  $('#dlgAct').showModal();
}
function velo(tit, txt) {
  $('#actVeloTit').textContent = tit;
  $('#actVeloTxt').textContent = txt;
  $('#actVelo').hidden = false;
}
// después de que el servidor se reinicia con la versión nueva, la página se recarga sola
function esperarVersionNueva(vieja) {
  const t0 = Date.now();
  const paso = async () => {
    try {
      const r = await fetch('/api/sistema', { cache: 'no-store' });
      if (r.ok) {
        const s = await r.json();
        if (s.version !== vieja) { location.reload(); return; }
        if (Date.now() - t0 > 25000 && ACTU.vioCaida) {
          velo('No se pudo actualizar', 'La app volvió a abrir con la versión ' + s.version + '. Probá de nuevo o bajala de la página de descargas.');
          setTimeout(() => location.reload(), 6000);
          return;
        }
      } else ACTU.vioCaida = true;
    } catch (e) { ACTU.vioCaida = true; }
    if (Date.now() - t0 > 6 * 60000) {
      velo('Tarda más de lo normal', 'Si la app no se abre sola, abrila de nuevo desde el menú Inicio, el escritorio, Aplicaciones o Pinokio.');
      return;
    }
    setTimeout(paso, 2000);
  };
  setTimeout(paso, 2500);
}
async function seguirActu() {
  clearTimeout(ACTU.poll);
  let a;
  try { a = await api('/api/actualizacion'); } catch (e) {
    // el servidor ya se cerró para instalar
    velo('Instalando la versión nueva…', 'La app se vuelve a abrir sola en un momento. No cierres esta ventana.');
    esperarVersionNueva(ACTU.version);
    return;
  }
  ACTU.info = a;
  if (a.estado === 'bajando') {
    $('#actProg').hidden = false;
    $('#actBarra').style.width = (100 * (a.avance || 0)).toFixed(0) + '%';
    $('#actTexto').textContent = a.texto || '';
    ACTU.poll = setTimeout(seguirActu, 600);
  } else if (a.estado === 'reiniciando') {
    $('#dlgAct').close();
    velo('Instalando la versión ' + a.ultima + '…', (a.texto || '') + ' No cierres esta ventana.');
    esperarVersionNueva(ACTU.version);
  } else if (a.estado === 'reiniciar_pinokio') {
    $('#actProg').hidden = true;
    $('#actSub').textContent = a.texto;
    $('#actYa').hidden = true;
    $('#actCerrar').textContent = 'Cerrar';
  } else if (a.estado === 'error') {
    $('#actProg').hidden = true;
    $('#actError').hidden = false;
    $('#actError').textContent = a.error || 'No se pudo actualizar';
    $('#actYa').disabled = false;
    $('#actPagina').hidden = false;
    $('#actPagina').href = a.pagina || '#';
  }
}
$('#btnActualizar').onclick = () => abrirDlgActu();
$('#actCerrar').onclick = () => { clearTimeout(ACTU.poll); $('#dlgAct').close(); };
$('#actYa').onclick = async () => {
  $('#actYa').disabled = true;
  $('#actError').hidden = true;
  try {
    ACTU.version = (S.sistema && S.sistema.version) || (ACTU.info && ACTU.info.actual);
    ACTU.info = await api('/api/actualizar', { method: 'POST' });
    seguirActu();
  } catch (e) {
    $('#actError').hidden = false;
    $('#actError').textContent = e.message;
    $('#actYa').disabled = false;
  }
};
// tocar la versión (en el chip de la GPU) busca actualizaciones
$('#chipGpu').addEventListener('click', async () => {
  const a = await buscarActu(true);
  if (!a) { toast('No pude ver si hay versión nueva', true); return; }
  if (a.hay) abrirDlgActu();
  else toast(a.error ? 'No pude ver si hay versión nueva (¿sin internet?)' : 'Tenés la última versión (' + a.actual + ')');
});
$('#chipGpu').style.cursor = 'pointer';
setTimeout(() => buscarActu(false), 12000);   // el servidor la consulta al arrancar
setInterval(() => buscarActu(false), 3 * 3600 * 1000);
