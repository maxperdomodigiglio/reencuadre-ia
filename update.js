// Reencuadre IA — actualizar: baja la última versión de GitHub, actualiza dependencias y vuelve a poner torch con CUDA
module.exports = {
  run: [
    {
      method: "shell.run",
      params: { message: "git pull" }
    },
    {
      method: "shell.run",
      params: {
        venv: "env",
        message: [
          "uv pip install -r requirements.txt"
        ]
      }
    },
    {
      method: "script.start",
      params: {
        uri: "torch.js",
        params: {
          venv: "env"
        }
      }
    }
  ]
}
