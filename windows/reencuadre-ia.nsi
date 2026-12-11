; Instalador de Windows de Retimorph (antes Reencuadre IA) (NSIS 3). Liviano: trae la app, uv y el lanzador.
; Python 3.11, PyTorch (CUDA si hay placa NVIDIA) y los modelos se bajan al instalar con instalar.cmd.
; Compilar (Linux o Windows):  makensis -DVERSION=1.7.0 -DUV=ruta\a\uv.exe windows/reencuadre-ia.nsi

; 64 bits: un instalador de 32 bits ve SysWOW64 en lugar de System32 y no encuentra nvidia-smi
Target amd64-unicode
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"

!ifndef VERSION
  !define VERSION "1.11.0"
!endif
; VIProductVersion exige cuatro números (X.Y.Z.W). Con una versión que no sea solo números (por ejemplo 1.11.0-beta),
; pasar también -DVIVERSION=1.11.0.0; si no, se usa VERSION con ".0" al final.
!ifndef VIVERSION
  !define VIVERSION "${VERSION}.0"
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
VIProductVersion "${VIVERSION}"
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
!define MUI_DIRECTORYPAGE_TEXT_TOP "Elegí una carpeta nueva o vacía (o la de una instalación anterior de ${NOMBRE}). No se puede instalar en la raíz de un disco ni en carpetas con otros archivos."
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

; Carpetas donde no se puede instalar: la raíz de un disco o una carpeta del sistema o del usuario. El desinstalador
; borra subcarpetas con nombres comunes (app, env, logs, proyectos…): instalar ahí directamente sería peligroso.
!macro RUTA_PELIGROSA RUTA RESULTADO
  StrCpy ${RESULTADO} 0
  StrLen $R8 "${RUTA}"
  ${If} $R8 < 4
    StrCpy ${RESULTADO} 1
  ${ElseIf} "${RUTA}" == "$WINDIR"
  ${OrIf} "${RUTA}" == "$SYSDIR"
  ${OrIf} "${RUTA}" == "$PROGRAMFILES"
  ${OrIf} "${RUTA}" == "$PROGRAMFILES64"
  ${OrIf} "${RUTA}" == "$PROFILE"
  ${OrIf} "${RUTA}" == "$DOCUMENTS"
  ${OrIf} "${RUTA}" == "$DESKTOP"
  ${OrIf} "${RUTA}" == "$APPDATA"
  ${OrIf} "${RUTA}" == "$LOCALAPPDATA"
  ${OrIf} "${RUTA}" == "$LOCALAPPDATA\Programs"
  ${OrIf} "${RUTA}" == "$TEMP"
    StrCpy ${RESULTADO} 1
  ${EndIf}
!macroend

; La carpeta tiene que ser nueva, estar vacía o ser una instalación anterior de la app: así el desinstalador solo
; puede borrar lo que puso Retimorph (aunque haya carpetas con nombres comunes como proyectos o logs).
Function CarpetaPropia  ; $R9 = 1 si $INSTDIR sirve
  StrCpy $R9 1
  ${If} ${FileExists} "$INSTDIR\lanzador.pyw"
    Return
  ${EndIf}
  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    Return
  ${EndIf}
  FindFirst $R6 $R7 "$INSTDIR\*.*"
  cp_otro:
    StrCmp $R7 "" cp_fin
    StrCmp $R7 "." cp_sig
    StrCmp $R7 ".." cp_sig
    StrCpy $R9 0
    Goto cp_fin
  cp_sig:
    FindNext $R6 $R7
    Goto cp_otro
  cp_fin:
  FindClose $R6
FunctionEnd

Function .onVerifyInstDir
  !insertmacro RUTA_PELIGROSA "$INSTDIR" $R9
  ${If} $R9 == 1
    Abort  ; deshabilita «Instalar» hasta que se elija una carpeta propia (por ejemplo ...\Retimorph)
  ${EndIf}
  Call CarpetaPropia
  ${If} $R9 == 0
    Abort  ; carpeta con archivos de otra cosa
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro RUTA_PELIGROSA "$INSTDIR" $R9
  ${If} $R9 == 1
  ${OrIfNot} ${FileExists} "$INSTDIR\lanzador.pyw"
    MessageBox MB_ICONSTOP "La carpeta $INSTDIR no parece una instalación de ${NOMBRE}: no se borra nada." /SD IDOK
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
  File "verificar_wheel.py"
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
  ; «Modificar» en Aplicaciones instaladas corre la reparación (la misma que el acceso «Reparar instalación»)
  WriteRegStr HKCU "${CLAVE}" "ModifyPath" '"$SYSDIR\cmd.exe" /c ""$INSTDIR\instalar.cmd""'
  DeleteRegValue HKCU "${CLAVE}" "NoModify"
  WriteRegDWORD HKCU "${CLAVE}" "NoRepair" 1
  WriteRegDWORD HKCU "${CLAVE}" "EstimatedSize" 4500000

  CreateDirectory "$SMPROGRAMS\${NOMBRE}"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\Videos de ${NOMBRE}.lnk" "$DATOS"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\Reparar instalación.lnk" "$INSTDIR\instalar.cmd" "" "$INSTDIR\icono.ico"
  CreateShortCut "$SMPROGRAMS\${NOMBRE}\Desinstalar ${NOMBRE}.lnk" "$INSTDIR\Desinstalar.exe"

  DetailPrint "Instalando Python, PyTorch y los modelos (unos 4 GB la primera vez; el avance se ve en la ventana negra)..."
  SetOutPath "$INSTDIR"  ; instalar.cmd también se ubica solo en su carpeta y registra en logs\instalacion.txt
  ExecWait '"$SYSDIR\cmd.exe" /c ""$INSTDIR\instalar.cmd""' $0

  ; los accesos que abren la app se crean solo si el entorno de Python quedó instalado (si no, apuntarían a un
  ; archivo que no existe). Si falta, «Reparar instalación» los crea cuando termina bien.
  ${If} ${FileExists} "$INSTDIR\env\Scripts\pythonw.exe"
    CreateShortCut "$SMPROGRAMS\${NOMBRE}\${NOMBRE}.lnk" "$INSTDIR\env\Scripts\pythonw.exe" '"$INSTDIR\lanzador.pyw"' "$INSTDIR\icono.ico"
    CreateShortCut "$DESKTOP\${NOMBRE}.lnk" "$INSTDIR\env\Scripts\pythonw.exe" '"$INSTDIR\lanzador.pyw"' "$INSTDIR\icono.ico"
    Delete "$INSTDIR\accesos_pendientes"
  ${Else}
    FileOpen $1 "$INSTDIR\accesos_pendientes" w
    FileWrite $1 "1"
    FileClose $1
  ${EndIf}
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "No se pudieron instalar todos los componentes (código $0). Revisá la conexión a internet y usá $\"Reparar instalación$\" en el menú Inicio: lo ya descargado no se vuelve a bajar. Los accesos para abrir ${NOMBRE} se crean cuando la reparación termina bien." /SD IDOK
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
  Delete "$INSTDIR\accesos_pendientes"
  RMDir /r "$INSTDIR\actualizacion"
  Delete "$INSTDIR\Desinstalar.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\${NOMBRE}.lnk"
  RMDir /r "$SMPROGRAMS\${NOMBRE}"
  DeleteRegKey HKCU "${CLAVE}"
SectionEnd
