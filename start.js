// Reencuadre IA — arranque
// Lanza el servidor local y captura su URL para el botón "Abrir Reencuadre IA" del menú.
module.exports = {
  daemon: true,
  run: [
    {
      method: "shell.run",
      params: {
        venv: "env",
        env: { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
        message: [
          "python app/server.py"
        ],
        on: [{
          // el servidor imprime "Running on local URL:  http://127.0.0.1:7870"
          event: "/(http:\\/\\/[0-9.:]+)/",
          done: true
        }]
      }
    },
    {
      // Guarda la URL: pinokio.js la usa para mostrar "Abrir Reencuadre IA"
      method: "local.set",
      params: {
        url: "{{input.event[1]}}"
      }
    }
  ]
}
