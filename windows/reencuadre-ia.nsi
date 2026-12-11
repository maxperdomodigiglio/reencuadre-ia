; Instalador de Windows de Retimorph (antes Reencuadre IA) (NSIS 3). Liviano: trae la app, uv y el lanzador.
; Python 3.11, PyTorch (CUDA si hay placa NVIDIA) y los modelos se bajan al instalar con instalar.cmd.
; Compilar (Linux o Windows):  makensis -DVERSION=1.7.0 -DUV=ruta\a\uv.exe windows/reencuadre-ia.nsi

; 64 bits: un instalador de 32 bits ve SysWOW64 en lugar de System32 y no encuentra nvidia-smi
Target amd64-unicode
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"

!ifndef VERSION
  !define VERSION "1.10.0"
!endif
!ifndef UV
  !define UV "uv.exe"
!endif
!define NOMBRE "Retimorph"
; nombre anterior: se usa para encontrar y limpiar lo que dejó una instalación vieja
!define VIEJO "Reencuadre IA"
!define CLAVE "Software\Microsoft\Windows\CurrentVersion\Uninstall\ReencuadreIA"
Var DATOS  ; carpeta de videos (entrada, salidas, luts)

Name "${NOMBRE}"
OutFile "..\dist\Retimorph-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Retimorph"
InstallDirRegKey HKCU "${CLAVE}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${NOMBRE} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${NOMBRE}"
VIAddVersionKey "FileDescription" "Instalador de ${NOMBRE}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "MIT - github.com/maxperdomodigiglio/reencuadre-ia"

!define MUI_ICON "icono.ico"
!define MUI_UNICON "icono.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Instalar ${NOMBRE} ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Advanced video processing: reframe, reshape, retiming.$\r$\nOptical flow, reencuadre vertical con seguimiento, estabilización con giroscopio, corrección de lente y color.$\r$\n$\r$\nDurante la instalación se bajan Python, PyTorch (con CUDA si tenés placa NVIDIA) y los modelos: unos 4 GB la primera vez. Se abre una ventana negra con el avance; no la cierres.$\r$\n$\r$\nTus videos van a quedar en Documentos\Retimorph (si ya tenías Documentos\Reencuadre IA, se sigue usando esa)."
!define MUI_FINISHPAGE_TITLE "${NOMBRE} quedó instalado"
!define MUI_FINISHPAGE_TEXT "Lo encontrás en el menú Inicio y en el escritorio. Tus videos: $DATOS (carpetas entrada, salidas y luts).$\r$\n$\r$\nSi algo falla, usá $\"Reparar instalación$\" en el menú Inicio."
!define MUI_FINISHPAGE_RUN ""
!define MUI_FINISHPAGE_RUN_FUNCTION AbrirApp
!define MUI_FINISHPAGE_RUN_TEXT "Abrir ${NOMBRE}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Spanish"

Function AbrirApp
  ${If} ${FileExists} "$INSTDIR\env\Scripts\pythonw.exe"
    Exec '"$INSTDIR\env\Scripts\pythonw.exe" "$INSTDIR\lanzador.pyw"'
  ${EndIf}
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "${NOMBRE} necesita Windows de 64 bits." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section "Retimorph" SecPrincipal
  SetOutPath "$INSTDIR\app"
  File /r /x "__pycache__" /x "*.pyc" "..\app\*.*"
  SetOutPath "$INSTDIR"
  File "..\requirements.txt"
  File "..\LICENSE"
  File "..\README.md"
  File "/oname=uv.exe" "${UV}"
  File "instalar.cmd"
  File "lanzador.pyw"
  File "icono.ico"
  CreateDirectory "$INSTDIR\modelos"
  CreateDirectory "$INSTDIR\proyectos"
  CreateDirectory "$INSTDIR\logs"
  ; carpeta de videos: la que ya usaba esta instalación, la de antes del cambio de nombre o Documentos\Retimorph
  ReadINIStr $DATOS "$INSTDIR\config.ini" "rutas" "datos"
  ${If} $DATOS == ""
    ${If} ${FileExists} "$DOCUMENTS\${VIEJO}\*.*"
      StrCpy $DATOS "$DOCUMENTS\${VIEJO}"
    ${Else}
      StrCpy $DATOS "$DOCUMENTS\${NOMBRE}"
    ${EndIf}
  ${EndIf}
  CreateDirectory "$DATOS\entrada"
  CreateDirectory "$DATOS\salidas"
  CreateDirectory "$DATOS\luts"
  WriteINIStr "$INSTDIR\config.ini" "rutas" "datos" "$DATOS"

  ; accesos directos con el nombre viejo
  Delete "$DESKTOP\${VIEJO}.lnk"
  RMDir /r "$SMPROGRAMS\${VIEJO}"

  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  WriteRegStr HKCU "${CLAVE}" "DisplayName" "${NOMBRE}"
  WriteRegStr HKCU "${CLAVE}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${CLAVE}" "Publisher" "maxperdomodigiglio"
  WriteRegStr HKCU "${CLAVE}" "URLInfoAbout" "https://github.com/maxperdomodigiglio/reencuadre-ia"
  WriteRegStr HKCU "${CLAVE}" "DisplayIcon" "$INSTDIR\icono.ico"
  WriteRegStr HKCU "${CLAVE}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${CLAVE}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKCU "${CLAVE}" "NoModify" 1
  WriteRegDWORD HKCU "${CLAVE}" "NoRepair" 1
  WriteRegDWORD HKCU "${CLAVE}" "EstimatedSize" 4500000

  CreateDirectory "$SMPROGRAMS\${NOMBRE}"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\${NOMBRE}.lnk" "$INSTDIR\env\Scripts\pythonw.exe" '"$INSTDIR\lanzador.pyw"' "$INSTDIR\icono.ico"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\Videos de ${NOMBRE}.lnk" "$DATOS"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\Reparar instalación.lnk" "$INSTDIR\instalar.cmd" "" "$INSTDIR\icono.ico"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\Desinstalar ${NOMBRE}.lnk" "$INSTDIR\Desinstalar.exe"
  CreateShortCut "$DESKTOP\${NOMBRE}.lnk" "$INSTDIR\env\Scripts\pythonw.exe" '"$INSTDIR\lanzador.pyw"' "$INSTDIR\icono.ico"

  DetailPrint "Instalando Python, PyTorch y los modelos (unos 4 GB la primera vez; el avance se ve en la ventana negra)..."
  ExecWait '"$SYSDIR\cmd.exe" /c ""$INSTDIR\instalar.cmd""' $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "No se pudieron instalar todos los componentes (código $0). Revisá la conexión a internet y usá $\"Reparar instalación$\" en el menú Inicio: lo ya descargado no se vuelve a bajar." /SD IDOK
  ${EndIf}
SectionEnd

Section "Uninstall"
  ; solo lo que crea la app (no se borra la carpeta de videos de Documentos)
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\env"
  RMDir /r "$INSTDIR\python"
  RMDir /r "$INSTDIR\cache"
  RMDir /r "$INSTDIR\modelos"
  RMDir /r "$INSTDIR\proyectos"
  RMDir /r "$INSTDIR\secuencias"
  RMDir /r "$INSTDIR\logs"
  RMDir /r "$INSTDIR\perfil-ventana"
  Delete "$INSTDIR\requirements.txt"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\uv.exe"
  Delete "$INSTDIR\instalar.cmd"
  Delete "$INSTDIR\lanzador.pyw"
  Delete "$INSTDIR\icono.ico"
  Delete "$INSTDIR\config.ini"
  Delete "$INSTDIR\red.json"
  Delete "$INSTDIR\preferencias.json"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\${NOMBRE}.lnk"
  RMDir /r "$SMPROGRAMS\${NOMBRE}"
  DeleteRegKey HKCU "${CLAVE}"
SectionEnd
