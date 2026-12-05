; Varde – Windows installer (per-user, no administrator rights needed)
; Built with makensis from the packaged app in release/win-unpacked.
; Varde was called "Sanctions Screener" up to version 1.2; this installer replaces such an installation.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"
!include "FileFunc.nsh"

!ifndef WS_CHILD
  !define WS_CHILD 0x40000000
!endif
!ifndef WS_VISIBLE
  !define WS_VISIBLE 0x10000000
!endif
!ifndef SS_BITMAP
  !define SS_BITMAP 0x0000000E
!endif
!define /math SLIDE_TEXT_STYLE ${WS_CHILD} | ${WS_VISIBLE}
!define /math SLIDE_IMG_STYLE ${SLIDE_TEXT_STYLE} | ${SS_BITMAP}
!define SLIDE_MS 2600 ; each information screen stays at least this long (not in silent installs)

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define APPNAME "Varde"
!define APPEXE "Varde.exe"
!define PUBLISHER "Elies Bazine and contributors"
!define REGKEY "Software\Varde"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Varde"
!define TASKNAME "Varde daily jobs"
!define LEGACY_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SanctionsScreener"
!define LEGACY_EXE "Sanctions Screener.exe"
!define LEGACY_TASK "Sanctions Screener daily jobs"

Name "${APPNAME}"
OutFile "../release/Varde-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
InstallDirRegKey HKCU "${REGKEY}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APPNAME} ${VERSION} – open screening and due diligence for civil society"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${APPNAME} installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "${PUBLISHER} · EUPL-1.2"

Var HadLegacyTask
Var SlideImg
Var SlideTitle
Var SlideBody
Var SlideStart
Var SlideFont
Var IsUpdate ; 1 when Varde started the installer to update itself (/update)
ShowInstDetails nevershow ; the details area shows information about Varde instead

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEFINISHPAGE_BITMAP "installer\side.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "installer\side.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "installer\header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "installer\header.bmp"
!define MUI_WELCOMEPAGE_TITLE "Install ${APPNAME} ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Open screening and due diligence for civil society – check suppliers, staff, consultants and partners against sanctions and debarment lists, with a record donors and auditors can follow.$\r$\n$\r$\nNew in ${VERSION}: consultants and staff linked to the companies they work through, vendors to their owners and directors, and network exports to Maltego, Gephi, Neo4j and other investigation tools.$\r$\n$\r$\nVarde is installed for your Windows account only and needs no administrator rights. Your data is not stored in the program folder. If Sanctions Screener (Varde's earlier name) is installed, it is replaced and your database and settings are kept.$\r$\n$\r$\nClick Next to continue."
!define MUI_LICENSEPAGE_TEXT_TOP "Varde is free and open source software."
!define MUI_LICENSEPAGE_TEXT_BOTTOM "The licence gives you the right to use, share and change Varde. Click I Agree to continue."
!define MUI_FINISHPAGE_TITLE "${APPNAME} is ready"
!define MUI_FINISHPAGE_TEXT "Varde is installed.$\r$\n$\r$\nThe first time it opens, create a shared database in a network folder for your team – or connect to the one a colleague has set up. Not ready yet? Choose Practise in the training workspace first: fictional cases, model answers, nothing to break.$\r$\n$\r$\nA cairn for every step."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APPEXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APPNAME} now"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\WHATS-NEW.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Show what is new in ${VERSION}"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

; an update from inside Varde skips the welcome, licence and folder pages
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenUpdating
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenUpdating
!insertmacro MUI_PAGE_LICENSE "../LICENSE"
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipWhenUpdating
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_PAGE_HEADER_TEXT "Installing ${APPNAME}"
!define MUI_PAGE_HEADER_SUBTEXT "While the files are copied, here is what Varde does for your organisation."
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "Installation complete"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "Varde is installed. Click Next to finish."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW SlidesShow
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

;------------------------------------------------------------------ information screens
; While installing, the area that normally lists copied files shows a series of short screens
; about Varde: an icon, a heading and a few sentences. They are plain Windows text controls,
; so they follow the system font and size and work with screen readers.
Function SkipWhenUpdating
  ${If} $IsUpdate == 1
    Abort
  ${EndIf}
FunctionEnd

Function .onInstSuccess
  ; a silent update (/S /update, e.g. pushed by IT) starts Varde again afterwards
  ${If} ${Silent}
  ${AndIf} $IsUpdate == 1
    Exec '"$INSTDIR\${APPEXE}"'
  ${EndIf}
FunctionEnd

Function .onInit
  StrCpy $IsUpdate 0
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/update" $R1
  ${IfNot} ${Errors}
    StrCpy $IsUpdate 1
  ${EndIf}
  InitPluginsDir
  File "/oname=$PLUGINSDIR\slide1.bmp" "installer\slide1.bmp"
  File "/oname=$PLUGINSDIR\slide2.bmp" "installer\slide2.bmp"
  File "/oname=$PLUGINSDIR\slide3.bmp" "installer\slide3.bmp"
  File "/oname=$PLUGINSDIR\slide4.bmp" "installer\slide4.bmp"
  File "/oname=$PLUGINSDIR\slide5.bmp" "installer\slide5.bmp"
  File "/oname=$PLUGINSDIR\slide6.bmp" "installer\slide6.bmp"
  File "/oname=$PLUGINSDIR\slide7.bmp" "installer\slide7.bmp"
  File "/oname=$PLUGINSDIR\slide8.bmp" "installer\slide8.bmp"
  File "/oname=$PLUGINSDIR\slide9.bmp" "installer\slide9.bmp"
FunctionEnd

Function SlidesShow
  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 1016 ; the (hidden) list of copied files: its place is used for the screens
  System::Call "*(i,i,i,i) p .r2"
  System::Call "user32::GetWindowRect(p r1, p r2)"
  System::Call "user32::MapWindowPoints(p 0, p r0, p r2, i 2)"
  System::Call "*$2(i .r3, i .r4, i .r5, i .r6)"
  System::Free $2
  IntOp $7 $5 - $3
  IntOp $8 $6 - $4
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i ${SLIDE_IMG_STYLE}, i r3, i r4, i 48, i 48, p r0, p 0, p 0, p 0) p .s'
  Pop $SlideImg
  IntOp $9 $3 + 64
  IntOp $7 $7 - 64
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i ${SLIDE_TEXT_STYLE}, i r9, i r4, i r7, i 24, p r0, p 0, p 0, p 0) p .s'
  Pop $SlideTitle
  IntOp $4 $4 + 28
  IntOp $8 $8 - 28
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i ${SLIDE_TEXT_STYLE}, i r9, i r4, i r7, i r8, p r0, p 0, p 0, p 0) p .s'
  Pop $SlideBody
  SendMessage $0 ${WM_GETFONT} 0 0 $1
  SendMessage $SlideBody ${WM_SETFONT} $1 1
  CreateFont $SlideFont "$(^Font)" 11 700
  SendMessage $SlideTitle ${WM_SETFONT} $SlideFont 1
  ${If} $IsUpdate == 1
    GetDlgItem $1 $HWNDPARENT 1037
    SendMessage $1 ${WM_SETTEXT} 0 "STR:Updating ${APPNAME} to ${VERSION}"
    GetDlgItem $1 $HWNDPARENT 1038
    SendMessage $1 ${WM_SETTEXT} 0 "STR:Your database and settings are kept. Here is what Varde does while the files are copied."
  ${EndIf}
FunctionEnd

; Show screen n; the previous one stays at least SLIDE_MS so it can be read.
Function ShowSlide
  ; stack in: number, title, body (body on top)
  Exch $R2
  Exch
  Exch $R1
  Exch 2
  Exch $R0
  ${IfNot} ${Silent}
    ${If} $SlideStart != ""
      System::Call "kernel32::GetTickCount() i .r9"
      IntOp $9 $9 - $SlideStart
      ${If} $9 < ${SLIDE_MS}
        IntOp $9 ${SLIDE_MS} - $9
        Sleep $9
      ${EndIf}
    ${EndIf}
    System::Call 'user32::LoadImage(p 0, t "$PLUGINSDIR\slide$R0.bmp", i 0, i 0, i 0, i 0x10) p .r9'
    SendMessage $SlideImg ${STM_SETIMAGE} 0 $9
    SendMessage $SlideTitle ${WM_SETTEXT} 0 "STR:$R1"
    SendMessage $SlideBody ${WM_SETTEXT} 0 "STR:$R2"
    System::Call "kernel32::GetTickCount() i .r9"
    StrCpy $SlideStart $9
  ${EndIf}
  Pop $R0
  Pop $R2
  Pop $R1
FunctionEnd

!macro SLIDE N TITLE BODY
  Push "${N}"
  Push "${TITLE}"
  Push "${BODY}"
  Call ShowSlide
!macroend

Section "Install"
  !insertmacro SLIDE 1 "Varde – a cairn for every step" "On the open fells of Norway and Sweden, walkers follow cairns: stacks of stone, each built within sight of the next. Varde marks the same kind of path for due diligence – from a name to a decision your donors and auditors can follow."
  ; close running copies (they may be sitting in the system tray); an update gives Varde a moment to close itself
  ${If} $IsUpdate == 1
    Sleep 2500
  ${EndIf}
  nsExec::Exec 'taskkill /IM "${APPEXE}" /T /F'
  nsExec::Exec 'taskkill /IM "${LEGACY_EXE}" /T /F'
  Sleep 800

  ; replace Sanctions Screener (the earlier name), keeping its database and settings
  StrCpy $HadLegacyTask "0"
  nsExec::ExecToStack 'schtasks /Query /TN "${LEGACY_TASK}"'
  Pop $0
  Pop $1
  ${If} $0 == "0"
    StrCpy $HadLegacyTask "1"
  ${EndIf}
  ReadRegStr $2 HKCU "${LEGACY_UNINSTKEY}" "InstallLocation"
  ${If} $2 != ""
    DetailPrint "Removing Sanctions Screener (replaced by Varde) from $2"
    ${If} ${FileExists} "$2\Uninstall Sanctions Screener.exe"
      ExecWait '"$2\Uninstall Sanctions Screener.exe" /S _?=$2'
    ${EndIf}
    RMDir /r "$2"
    Delete "$DESKTOP\Sanctions Screener.lnk"
    RMDir /r "$SMPROGRAMS\Sanctions Screener"
    DeleteRegKey HKCU "${LEGACY_UNINSTKEY}"
    DeleteRegKey HKCU "Software\SanctionsScreener"
  ${EndIf}
  nsExec::Exec 'schtasks /Delete /F /TN "${LEGACY_TASK}"'

  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  !insertmacro SLIDE 2 "The lists that matter, kept up to date" "UN, EU, UK, US, Australian, Canadian and World Bank lists, plus exclusion lists you keep yourself. Names are compared across alphabets and spellings – Arabic, Cyrillic and Chinese script included – and every list version is kept."
  File "../release/win-unpacked/*.dll"
  File "../release/win-unpacked/*.pak"
  File /r "../release/win-unpacked/locales"
  !insertmacro SLIDE 3 "New in ${VERSION}: people linked to companies" "Link each consultant to the firm they work through and each vendor to its owners and directors – by hand, from a Company column in a spreadsheet, or from pasted text. Varde flags anyone working through a listed company."
  File /r "../release/win-unpacked/resources"
  !insertmacro SLIDE 4 "Bring parties in, check a name" "Import from any Excel version, CSV, PDF, Word or pasted text – you review what Varde found before anything is saved. Check one name against the lists, your own records, or both, before you sign."
  File "../release/win-unpacked/${APPEXE}"
  !insertmacro SLIDE 5 "New in ${VERSION}: take the network further" "Export a party's network with its list matches to Maltego, Gephi, yEd, Neo4j or i2 Analyst's Notebook for deeper investigation. Every export is recorded in the audit trail."
  File "../release/win-unpacked/*.dat"
  File "../release/win-unpacked/*.bin"
  File "../release/win-unpacked/*.json"
  File "../release/win-unpacked/*.txt"
  File "../release/win-unpacked/*.html"
  File "installer\WHATS-NEW.txt"
  !insertmacro SLIDE 6 "A record auditors can trust" "Two officers decide every possible match and managers sign off confirmed ones. Decisions, list versions and reports are kept in a tamper-evident audit trail, and each report states the matching method used."
  WriteUninstaller "$INSTDIR\Uninstall ${APPNAME}.exe"
  !insertmacro SLIDE 7 "Your data stays with you" "Varde runs on your own computers and a shared folder in your office – nothing is sent to a cloud service. Retention periods, erasure and access requests are built in."

  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortcut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0
  CreateShortcut "$SMPROGRAMS\${APPNAME}\Uninstall ${APPNAME}.lnk" "$INSTDIR\Uninstall ${APPNAME}.exe"
  CreateShortcut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0

  ; the daily Windows task moves to the new name and program path (06:30; change it under Screening runs)
  ${If} $HadLegacyTask == "1"
    nsExec::Exec 'schtasks /Create /F /SC DAILY /ST 06:30 /TN "${TASKNAME}" /TR "\"$INSTDIR\${APPEXE}\" --run-jobs"'
  ${EndIf}

  WriteRegStr HKCU "${REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${APPEXE}"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "EstimatedSize" 420000
  !insertmacro SLIDE 8 "Practise before it counts" "The training workspace has fictional cases, a second officer to approve your decisions and model answers – a safe place to learn screening before you start for real."
  !insertmacro SLIDE 9 "Ready" "Varde is installed. When it opens, connect your team's shared database – or practise in the training workspace first."
  Call HoldSlide
SectionEnd

; keep the last screen up long enough to be read
Function HoldSlide
  ${IfNot} ${Silent}
  ${AndIf} $SlideStart != ""
    System::Call "kernel32::GetTickCount() i .r9"
    IntOp $9 $9 - $SlideStart
    ${If} $9 < ${SLIDE_MS}
      IntOp $9 ${SLIDE_MS} - $9
      Sleep $9
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM "${APPEXE}" /T /F'
  ; remove the optional daily Windows task created from Screening runs
  nsExec::Exec 'schtasks /Delete /F /TN "${TASKNAME}"'
  Sleep 800
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "${REGKEY}"
  ; the shared database and its files folder are deliberately left in place
SectionEnd
