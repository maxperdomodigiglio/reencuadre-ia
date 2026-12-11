// Retimorph — actualizar: baja la última versión de GitHub, actualiza dependencias, vuelve a poner torch con CUDA y baja los modelos nuevos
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
    },
    // modelos nuevos (por ejemplo YOLO26): se bajan ahora y no en el primer análisis
    {
      method: "shell.run",
      params: {
        venv: "env",
        env: { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
        message: [
          "python app/descargar_modelos.py"
        ]
      }
    }
  ]
}
