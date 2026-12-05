// Acceso desde el iPad o el celular dentro de la red local (lo activa la PC; el QR trae la clave).
(function () {
  const dlg = document.getElementById('dlgRed');
  const chk = document.getElementById('chkRed');

  async function pedir(url, datos) {
    const r = await fetch(url, datos ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.detail || ('Error ' + r.status));
    return j;
  }

  function mostrar(d) {
    chk.checked = !!d.pedido;
    const activa = d.activo && d.urls && d.urls.length;
    document.getElementById('redActiva').hidden = !activa;
    if (activa) {
      document.getElementById('imgRedQr').src = '/api/red/qr.png?t=' + Date.now();
      document.getElementById('redUrl').textContent = d.urls[0].replace(/\/$/, '');
    }
    const err = document.getElementById('redError');
    err.hidden = !d.error;
    err.textContent = d.error ? 'No pude abrir el acceso desde la red: ' + d.error : '';
    const b = document.getElementById('btnRed');
    b.textContent = activa ? '📱 iPad · activo' : '📱 iPad';
  }

  async function abrir() {
    try { mostrar(await pedir('/api/red')); } catch (e) { toast(e.message, true); }
    if (!dlg.open) dlg.showModal();
  }

  chk.addEventListener('change', async () => {
    chk.disabled = true;
    try { mostrar(await pedir('/api/red', { activo: chk.checked })); } catch (e) { toast(e.message, true); }
    chk.disabled = false;
  });
  document.getElementById('btnRedClave').addEventListener('click', async () => {
    try { mostrar(await pedir('/api/red', { activo: true, nueva_clave: true })); toast('Clave nueva: escaneá el código otra vez desde el iPad'); } catch (e) { toast(e.message, true); }
  });
  document.getElementById('btnRedCerrar').addEventListener('click', () => dlg.close());
  document.getElementById('btnRed').addEventListener('click', abrir);

  // el botón aparece solo en la PC; en el iPad se ocultan las acciones que pasan en la PC
  (async function arrancar() {
    for (let i = 0; i < 50 && !(typeof S !== 'undefined' && S.sistema); i++) await new Promise((ok) => setTimeout(ok, 200));
    if (!(typeof S !== 'undefined' && S.sistema)) return;
    if (S.sistema.remoto) { document.body.classList.add('remoto'); return; }
    document.getElementById('btnRed').hidden = false;
    try { mostrar(await pedir('/api/red')); } catch (e) { /* nada */ }
  })();
})();
