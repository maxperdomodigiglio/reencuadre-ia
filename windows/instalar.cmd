@echo off
rem Retimorph - instala o repara los componentes: Python 3.11, PyTorch (CUDA si hay placa NVIDIA),
rem las dependencias y los modelos. Lo corre el instalador y el acceso "Reparar instalacion".
rem Forzar: instalar.cmd cuda   /   instalar.cmd cpu
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Retimorph - instalando componentes
set "APPDIR=%~dp0"
set "UV=%APPDIR%uv.exe"
set "UV_CACHE_DIR=%APPDIR%cache\uv"
set "UV_PYTHON_INSTALL_DIR=%APPDIR%python"
set "UV_LINK_MODE=copy"
set "PY=%APPDIR%env\Scripts\python.exe"
set "LOG=%APPDIR%logs\instalacion.txt"
set "DESC=%APPDIR%cache\descargas"
set "CURL=%SystemRoot%\System32\curl.exe"
rem uv corta una descarga si se queda 30 s sin datos; con PyTorch (3,4 GB) pasa seguido
set "UV_HTTP_TIMEOUT=1800"
set "UV_CONCURRENT_DOWNLOADS=2"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
if not exist "%APPDIR%logs" mkdir "%APPDIR%logs"
rem la marca de "instalado" se quita mientras se instala; si algo falla y el entorno anterior sigue funcionando,
rem se vuelve a poner (ver :error), asi una reparacion cortada no deja inutilizable una instalacion que andaba
if exist "%APPDIR%env\.instalado" del "%APPDIR%env\.instalado" >nul 2>nul
echo ==== %date% %time% >> "%LOG%"

echo.
echo   Retimorph: instalando los componentes (Python, PyTorch y los modelos).
echo   La primera vez baja unos 4 GB y puede tardar entre 10 y 30 minutos.
echo   No cierres esta ventana: se cierra sola cuando termina.
echo.

echo [1/5] Python 3.11
"%UV%" python install 3.11 || goto :error
if not exist "%PY%" (
  "%UV%" venv "%APPDIR%env" --python 3.11 || goto :error
)

echo.
echo [2/5] Placa de video
rem nvidia-smi vive en System32 de 64 bits: desde un proceso de 32 bits se ve como Sysnative.
set "NVIDIA="
if /i "%~1"=="cuda" set "NVIDIA=forzado"
if /i "%~1"=="cpu" goto :tarjeta_lista
call :probar "%SystemRoot%\Sysnative\nvidia-smi.exe"
call :probar "%SystemRoot%\System32\nvidia-smi.exe"
call :probar "%ProgramW6432%\NVIDIA Corporation\NVSMI\nvidia-smi.exe"
if not defined NVIDIA (
  nvidia-smi -L >nul 2>nul
  if not errorlevel 1 set "NVIDIA=nvidia-smi"
)
if not defined NVIDIA (
  powershell -NoProfile -Command "if ((Get-CimInstance Win32_VideoController).Name -match 'NVIDIA') { exit 0 } else { exit 1 }" >nul 2>nul
  if not errorlevel 1 set "NVIDIA=windows"
)
:tarjeta_lista
if defined NVIDIA (
  echo   Placa NVIDIA encontrada: PyTorch con CUDA 12.8
  echo placa NVIDIA: si [%NVIDIA%] >> "%LOG%"
) else (
  echo   No encontre una placa NVIDIA: PyTorch para procesador. Funciona, pero el optical flow y el 4K van lentos.
  echo placa NVIDIA: no >> "%LOG%"
)

echo.
echo [3/5] PyTorch
if defined NVIDIA (
  call :torch_cuda || goto :error
) else (
  call :reintentar "%UV%" pip install --python "%PY%" torch==2.7.0 torchvision==0.22.0 --index-url https://download.pytorch.org/whl/cpu || goto :error
)

echo.
echo [4/5] Dependencias
call :reintentar "%UV%" pip install --python "%PY%" -r "%APPDIR%requirements.txt" || goto :error
if defined NVIDIA (
  "%PY%" -c "import sys, torch; sys.exit(0 if torch.version.cuda else 1)" >nul 2>nul || (
    echo   Las dependencias cambiaron PyTorch por la version sin CUDA: vuelvo a poner la de CUDA
    call :torch_cuda || goto :error
  )
)

echo.
echo [5/5] Modelos (YOLO, RIFE, Real-ESRGAN)
"%PY%" "%APPDIR%app\descargar_modelos.py" || goto :error

echo.
"%PY%" -c "import torch; ok = torch.cuda.is_available(); print('  PyTorch', torch.__version__, '- GPU:', torch.cuda.get_device_name(0) if ok else 'no')"
"%PY%" -c "import torch; ok = torch.cuda.is_available(); print('torch', torch.__version__, 'cuda', torch.version.cuda, 'gpu', torch.cuda.get_device_name(0) if ok else 'no')" >> "%LOG%" 2>&1
if defined NVIDIA (
  "%PY%" -c "import sys, torch; sys.exit(0 if torch.cuda.is_available() else 1)" >nul 2>nul || (
    echo.
    echo   Atencion: PyTorch con CUDA quedo instalado pero no ve la placa.
    echo   Actualiza el driver de NVIDIA desde nvidia.com y reinicia la PC.
    echo cuda no disponible: driver >> "%LOG%"
  )
)

echo listo> "%APPDIR%env\.instalado"
rem si la primera instalacion fallo, el instalador no creo los accesos de la app: se crean ahora que funciona
if exist "%APPDIR%accesos_pendientes" call :accesos
echo.
echo   Listo. Abri Retimorph desde el menu Inicio o el escritorio.
timeout /t 8 >nul
exit /b 0

:error
echo error >> "%LOG%"
echo.
echo   Hubo un error (mira el mensaje de arriba). Revisa la conexion a internet y volve a correr
echo   "Reparar instalacion" desde el menu Inicio. Lo ya descargado no se vuelve a bajar.
if exist "%PY%" (
  "%PY%" -c "import fastapi, uvicorn, numpy, cv2, psutil, torch, torchvision, ultralytics" >nul 2>nul
  if not errorlevel 1 (
    echo anterior> "%APPDIR%env\.instalado"
    echo entorno anterior en condiciones: se mantiene >> "%LOG%"
    echo   Mientras tanto, Retimorph sigue funcionando con los componentes que ya estaban instalados.
  )
)
pause
exit /b 1

:probar
if defined NVIDIA exit /b 0
if not exist "%~1" exit /b 0
"%~1" -L >nul 2>nul
if not errorlevel 1 set "NVIDIA=nvidia-smi"
exit /b 0

rem ---------------------------------------------------------------- accesos directos de la app (escritorio e Inicio)
:accesos
powershell -NoProfile -Command "$w = New-Object -ComObject WScript.Shell; $q = [char]34; $dirs = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'Retimorph')); foreach ($d in $dirs) { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d | Out-Null }; $s = $w.CreateShortcut((Join-Path $d 'Retimorph.lnk')); $s.TargetPath = $env:APPDIR + 'env\Scripts\pythonw.exe'; $s.Arguments = $q + $env:APPDIR + 'lanzador.pyw' + $q; $s.WorkingDirectory = $env:APPDIR; $s.IconLocation = $env:APPDIR + 'icono.ico'; $s.Save() }" >nul 2>nul
if not errorlevel 1 del "%APPDIR%accesos_pendientes" >nul 2>nul
echo accesos directos creados >> "%LOG%"
exit /b 0

rem ---------------------------------------------------------------- PyTorch con CUDA
rem Baja los wheels con curl (sigue desde donde se corto) y despues los instala desde el disco.
:torch_cuda
"%PY%" -c "import sys, importlib.metadata as m; sys.exit(0 if m.version('torch') == '2.7.0+cu128' and m.version('torchvision') == '0.22.0+cu128' else 1)" >nul 2>nul
if not errorlevel 1 (
  echo   PyTorch con CUDA ya estaba instalado
  exit /b 0
)
set "WT=%DESC%\torch-2.7.0+cu128-cp311-cp311-win_amd64.whl"
set "WV=%DESC%\torchvision-0.22.0+cu128-cp311-cp311-win_amd64.whl"
if not exist "%CURL%" goto :torch_uv
echo   Bajando PyTorch con CUDA, unos 3,4 GB. Si se corta, sigue solo desde donde quedo.
set "URL=https://download.pytorch.org/whl/cu128/torch-2.7.0%%2Bcu128-cp311-cp311-win_amd64.whl"
set "DEST=%WT%"
call :bajar || goto :torch_uv
set "URL=https://download.pytorch.org/whl/cu128/torchvision-0.22.0%%2Bcu128-cp311-cp311-win_amd64.whl"
set "DEST=%WV%"
call :bajar || goto :torch_uv
echo   Instalando PyTorch con CUDA...
"%UV%" pip install --python "%PY%" --no-cache --reinstall-package torch --reinstall-package torchvision "%WT%" "%WV%"
if not errorlevel 1 exit /b 0
echo   El archivo bajado parece danado: lo borro y pruebo de nuevo
del "%WT%" "%WV%" >nul 2>nul
:torch_uv
echo   Bajando PyTorch con CUDA con uv...
call :reintentar "%UV%" pip install --python "%PY%" --reinstall-package torch --reinstall-package torchvision "torch==2.7.0+cu128" "torchvision==0.22.0+cu128" --index-url https://download.pytorch.org/whl/cu128
exit /b %errorlevel%

rem Descarga URL en DEST con reanudacion; termina cuando el archivo es un zip completo.
:bajar
if not exist "%DESC%" mkdir "%DESC%"
set "N=0"
:bajar_otra
"%PY%" -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).close()" "%DEST%" >nul 2>nul
if not errorlevel 1 goto :bajar_verificar
rem lo bajado no es un wheel (por ejemplo una pagina de error o de un portal WiFi): se borra y se usa uv
if not exist "%DEST%" goto :bajar_seguir
"%PY%" -c "import sys; sys.exit(0 if open(sys.argv[1], 'rb').read(2) in (b'PK', b'') else 1)" "%DEST%" >nul 2>nul
if errorlevel 1 (
  echo   Lo descargado no es el archivo de PyTorch: lo borro y pruebo de otra forma
  echo descarga invalida: %URL% >> "%LOG%"
  del "%DEST%" >nul 2>nul
  exit /b 1
)
:bajar_seguir
set /a N+=1
if %N% gtr 40 exit /b 1
if %N% gtr 1 echo   La descarga se corto: sigo desde donde quedo, intento %N%
"%CURL%" -L -C - --connect-timeout 30 --speed-limit 20000 --speed-time 90 -w "%%{http_code}" -o "%DEST%" "%URL%" > "%DESC%\codigo.txt"
set "COD="
set /p COD=<"%DESC%\codigo.txt"
echo.
rem 416: lo que hay en disco no coincide con el archivo del servidor; 403/404: direccion invalida
if "%COD%"=="416" del "%DEST%" >nul 2>nul
if "%COD%"=="404" exit /b 1
if "%COD%"=="403" exit /b 1
timeout /t 3 >nul
goto :bajar_otra

rem Zip completo: se compara con la huella SHA-256 que publica PyTorch.
:bajar_verificar
"%PY%" "%APPDIR%verificar_wheel.py" "%DEST%" "%URL%"
if not errorlevel 1 exit /b 0
echo huella distinta: %URL% >> "%LOG%"
del "%DEST%" >nul 2>nul
exit /b 1

rem Corre un comando hasta 3 veces (cortes de red).
:reintentar
set "R=0"
:reintentar_otra
set /a R+=1
%*
if not errorlevel 1 exit /b 0
if %R% geq 3 exit /b 1
echo   Fallo, reintento %R% de 2 en 10 segundos...
timeout /t 10 >nul
goto :reintentar_otra
