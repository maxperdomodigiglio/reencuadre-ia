; Instalador de Windows de Reencuadre IA (Inno Setup 6).
; Es liviano: trae la app, uv y el lanzador; Python, PyTorch y los modelos se bajan al instalar (instalar.cmd).
; Lo compila GitHub Actions (.github/workflows/windows.yml):  ISCC /DMyAppVersion=1.2.0 windows\reencuadre-ia.iss

#define MyAppName "Reencuadre IA"
#ifndef MyAppVersion
  #define MyAppVersion "1.2.0"
#endif

[Setup]
AppId={{8E3F2A1C-5B7D-4C9E-A2F6-3D1B9E7C4A52}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=maxperdomodigiglio
AppPublisherURL=https://github.com/maxperdomodigiglio/reencuadre-ia
AppSupportURL=https://github.com/maxperdomodigiglio/reencuadre-ia
DefaultDirName={localappdata}\Programs\Reencuadre IA
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=ReencuadreIA-Setup-{#MyAppVersion}
SetupIconFile=icono.ico
UninstallDisplayIcon={app}\icono.ico
UninstallDisplayName={#MyAppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=yes

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Messages]
es.FinishedLabel=Reencuadre IA quedó instalado. Tus videos van en Documentos\Reencuadre IA (carpetas entrada, salidas y luts).

[Tasks]
Name: "escritorio"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: "..\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "__pycache__\*,*.pyc"
Source: "..\requirements.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "uv.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "instalar.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "lanzador.pyw"; DestDir: "{app}"; Flags: ignoreversion
Source: "icono.ico"; DestDir: "{app}"; Flags: ignoreversion

[Dirs]
Name: "{app}\modelos"
Name: "{app}\proyectos"
Name: "{app}\logs"
Name: "{userdocs}\Reencuadre IA\entrada"; Flags: uninsneveruninstall
Name: "{userdocs}\Reencuadre IA\salidas"; Flags: uninsneveruninstall
Name: "{userdocs}\Reencuadre IA\luts"; Flags: uninsneveruninstall

[INI]
Filename: "{app}\config.ini"; Section: "rutas"; Key: "datos"; String: "{userdocs}\Reencuadre IA"

[Icons]
Name: "{group}\Reencuadre IA"; Filename: "{app}\env\Scripts\pythonw.exe"; Parameters: """{app}\lanzador.pyw"""; WorkingDir: "{app}"; IconFilename: "{app}\icono.ico"
Name: "{group}\Videos de Reencuadre IA"; Filename: "{userdocs}\Reencuadre IA"
Name: "{group}\Reparar instalación"; Filename: "{app}\instalar.cmd"; WorkingDir: "{app}"; IconFilename: "{app}\icono.ico"
Name: "{group}\Desinstalar Reencuadre IA"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Reencuadre IA"; Filename: "{app}\env\Scripts\pythonw.exe"; Parameters: """{app}\lanzador.pyw"""; WorkingDir: "{app}"; IconFilename: "{app}\icono.ico"; Tasks: escritorio

[Run]
Filename: "{cmd}"; Parameters: "/c ""{app}\instalar.cmd"""; WorkingDir: "{app}"; StatusMsg: "Instalando Python, PyTorch y los modelos (la primera vez baja unos 4 GB; se ve el avance en la ventana negra)..."; Flags: waituntilterminated
Filename: "{app}\env\Scripts\pythonw.exe"; Parameters: """{app}\lanzador.pyw"""; WorkingDir: "{app}"; Description: "Abrir Reencuadre IA"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\env"
Type: filesandordirs; Name: "{app}\python"
Type: filesandordirs; Name: "{app}\cache"
Type: filesandordirs; Name: "{app}\modelos"
Type: filesandordirs; Name: "{app}\proyectos"
Type: filesandordirs; Name: "{app}\logs"
Type: filesandordirs; Name: "{app}\perfil-ventana"
Type: filesandordirs; Name: "{app}\app"
Type: files; Name: "{app}\config.ini"
