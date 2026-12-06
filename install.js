// Reencuadre IA — instalación
// 1) entorno Python 3.11 en la carpeta "env" con las dependencias
// 2) PyTorch con CUDA 12.8 para la placa NVIDIA (torch.js)
// 3) descarga de los modelos (YOLO, RIFE, Real-ESRGAN) a la carpeta "modelos"
// FFmpeg viene incluido en el paquete imageio-ffmpeg (con NVENC y x264).
module.exports = {
  requires: {
    bundle: "ai",
  },
  run: [
    {
      method: "shell.run",
      params: {
        venv: "env",
        venv_python: "3.11",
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
    {
      method: "shell.run",
      params: {
        venv: "env",
        env: { PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
        message: [
          "python app/descargar_modelos.py"
        ]
      }
    },
    // Contador: avisa a GitHub que se terminó una instalación (no baja nada útil y, si no hay internet, sigue igual)
    {
      when: "{{platform === 'win32'}}",
      method: "shell.run",
      params: {
        message: [
          "curl -s -L --max-time 20 -o NUL https://github.com/maxperdomodigiglio/reencuadre-ia/releases/download/contador/instalaciones-pinokio.txt || echo ok"
        ]
      }
    },
    {
      when: "{{platform !== 'win32'}}",
      method: "shell.run",
      params: {
        message: [
          "curl -s -L --max-time 20 -o /dev/null https://github.com/maxperdomodigiglio/reencuadre-ia/releases/download/contador/instalaciones-pinokio.txt || echo ok"
        ]
      }
    },
    {
      method: "notify",
      params: { html: "Reencuadre IA instalado. Tocá <b>Iniciar</b> y después <b>Abrir Reencuadre IA</b>." }
    }
  ]
}
