@echo off
rem Reencuadre IA - instala o repara los componentes: Python 3.11, PyTorch (CUDA si hay placa NVIDIA),
rem las dependencias y los modelos. Lo corre el instalador y el acceso "Reparar instalacion".
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Reencuadre IA - instalando componentes
set "APPDIR=%~dp0"
set "UV=%APPDIR%uv.exe"
set "UV_CACHE_DIR=%APPDIR%cache\uv"
set "UV_PYTHON_INSTALL_DIR=%APPDIR%python"
set "UV_LINK_MODE=copy"
set "PY=%APPDIR%env\Scripts\python.exe"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
if exist "%APPDIR%env\.instalado" del "%APPDIR%env\.instalado" >nul 2>nul

echo.
echo   Reencuadre IA: instalando los componentes (Python, PyTorch y los modelos).
echo   La primera vez baja unos 4 GB y puede tardar entre 10 y 30 minutos.
echo   No cierres esta ventana: se cierra sola cuando termina.
echo.

echo [1/4] Python 3.11
"%UV%" python install 3.11 || goto :error
if not exist "%PY%" (
  "%UV%" venv "%APPDIR%env" --python 3.11 || goto :error
)

echo.
echo [2/4] PyTorch
nvidia-smi -L >nul 2>nul
if %errorlevel%==0 (
  echo   Placa NVIDIA encontrada: PyTorch con CUDA 12.8
  "%UV%" pip install --python "%PY%" torch==2.7.0 torchvision==0.22.0 --index-url https://download.pytorch.org/whl/cu128 || goto :error
) else (
  echo   No encontre una placa NVIDIA: PyTorch para procesador. Funciona, pero el optical flow y el 4K van lentos.
  "%UV%" pip install --python "%PY%" torch==2.7.0 torchvision==0.22.0 --index-url https://download.pytorch.org/whl/cpu || goto :error
)

echo.
echo [3/4] Dependencias
"%UV%" pip install --python "%PY%" -r "%APPDIR%requirements.txt" || goto :error

echo.
echo [4/4] Modelos (YOLO, RIFE, Real-ESRGAN)
"%PY%" "%APPDIR%app\descargar_modelos.py" || goto :error

echo listo> "%APPDIR%env\.instalado"
echo.
echo   Listo. Abri Reencuadre IA desde el menu Inicio o el escritorio.
timeout /t 6 >nul
exit /b 0

:error
echo.
echo   Hubo un error (mira el mensaje de arriba). Revisa la conexion a internet y volve a correr
echo   "Reparar instalacion" desde el menu Inicio. Lo ya descargado no se vuelve a bajar.
pause
exit /b 1
