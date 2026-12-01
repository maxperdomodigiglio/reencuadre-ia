// Reencuadre IA — reset: borra SOLO el entorno virtual (env).
// No toca tus videos (entrada, salidas), tus proyectos ni los modelos descargados.
module.exports = {
  run: [
    {
      method: "fs.rm",
      params: { path: "env" }
    }
  ]
}
