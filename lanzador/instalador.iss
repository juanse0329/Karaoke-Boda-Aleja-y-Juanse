; Inno Setup: arma Instalador-Karaoke-<versión>.exe a partir de dist\KaraokeAJ
; La versión llega desde GitHub Actions con /DMyAppVersion=x.y.z

#ifndef MyAppVersion
  #define MyAppVersion "0.0.0"
#endif
#define MyAppName "Karaoke"
#define MyAppExe "KaraokeAJ.exe"

[Setup]
AppId={{7E3B1C52-9A4D-4E8B-B0F1-5C2D9E6A4B71}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher=Juanse
DefaultDirName={autopf}\Karaoke AJ
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=salida
OutputBaseFilename=Instalador-Karaoke-{#MyAppVersion}
SetupIconFile=Karaoke.ico
UninstallDisplayIcon={app}\{#MyAppExe}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "escritorio"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos:"

[Files]
Source: "dist\KaraokeAJ\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; Limpia archivos de la versión anterior antes de copiar los nuevos
Type: filesandordirs; Name: "{app}\_internal"

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; Tasks: escritorio

[Run]
; Permiso del firewall para que la tablet y el celular lleguen a Caddy (se borra y se crea para no duplicar)
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Karaoke AJ (Caddy)"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Karaoke AJ (Caddy)"" dir=in action=allow program=""{app}\_internal\bin\caddy.exe"" enable=yes profile=any"; Flags: runhidden
Filename: "{app}\{#MyAppExe}"; Description: "Abrir el Karaoke ahora"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Karaoke AJ (Caddy)"""; Flags: runhidden; RunOnceId: "firewall"

[Code]
// La ventana del lanzador usa Microsoft Edge WebView2 (viene con Windows 11 y casi todos los Windows 10).
function TieneWebView2(): Boolean;
var v: String;
begin
  Result :=
    RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) or
    RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v);
  Result := Result and (v <> '') and (v <> '0.0.0.0');
end;

procedure CurPageChanged(CurPageID: Integer);
var c: Integer;
begin
  if (CurPageID = wpFinished) and not TieneWebView2() then
  begin
    if MsgBox('Falta Microsoft Edge WebView2, que el Karaoke necesita para abrir su ventana.' + #13#10 +
              '¿Abrir la página de descarga ahora?', mbConfirmation, MB_YESNO) = IDYES then
      ShellExec('open', 'https://go.microsoft.com/fwlink/p/?LinkId=2124703', '', '', SW_SHOWNORMAL, ewNoWait, c);
  end;
end;
