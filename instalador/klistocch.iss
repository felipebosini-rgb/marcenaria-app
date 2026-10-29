; Instalador do servidor Klistocch (Inno Setup 6)
#define Nome "Klistocch Servidor"
#define Versao "1.0"

[Setup]
AppId={{7C0B8C1E-3A52-4F5B-9E1D-5A1D6B0C4F21}
AppName={#Nome}
AppVersion={#Versao}
AppPublisher=Klistocch Móveis Planejados
AppPublisherURL=https://www.klistocch.com.br/
DefaultDirName={autopf}\Klistocch
DefaultGroupName=Klistocch
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=saida
OutputBaseFilename=Klistocch-Servidor-Setup
SetupIconFile=klistocch.ico
UninstallDisplayIcon={app}\Klistocch.exe
UninstallDisplayName={#Nome}
WizardImageFile=wiz-grande.bmp
WizardSmallImageFile=wiz-pequena.bmp
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=force
RestartApplications=no

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktop"; Description: "Criar um atalho na área de trabalho"

[Dirs]
Name: "{commonappdata}\Klistocch"; Permissions: users-modify

[Files]
Source: "pacote\Klistocch.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "pacote\node.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "pacote\*.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "pacote\*.pem"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "pacote\web\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "pacote\fiscal\*"; DestDir: "{app}\fiscal"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Klistocch Servidor"; Filename: "{app}\Klistocch.exe"
Name: "{autodesktop}\Klistocch Servidor"; Filename: "{app}\Klistocch.exe"; Tasks: desktop

[Registry]
; o início automático é ligado pelo próprio Klistocch.exe na conta de quem usa (ver PrimeiroUso)

[Run]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Klistocch Servidor"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Klistocch Servidor"" dir=in action=allow program=""{app}\node.exe"" profile=private,domain enable=yes"; Flags: runhidden; StatusMsg: "Liberando no Firewall do Windows..."
Filename: "{app}\Klistocch.exe"; Description: "Abrir o servidor Klistocch"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Klistocch Servidor"""; Flags: runhidden; RunOnceId: "RegraFirewall"
