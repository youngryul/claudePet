; Up to v0.1.13 the app was called "AI Coding Pet". The NSIS template keys the install
; folder, uninstall entry and shortcuts on the product name, so renaming it installed
; the new version next to the old one, which kept starting at login and (sharing our
; identifier, hence the single-instance lock) kept the new one from opening.
;
; After the files are copied: move hooks and autostart to this install, remove the old
; app with its own uninstaller, then recreate the shortcuts it had. User data lives
; under the shared identifier and is not touched (silent uninstall keeps app data).

!define /ifndef LEGACY_NAME "AI Coding Pet"
!define LEGACY_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${LEGACY_NAME}"

!macro NSIS_HOOK_POSTINSTALL
  Push $0 ; old install dir
  Push $1 ; exit codes, scratch
  Push $2 ; had a desktop shortcut
  Push $3 ; had a start menu shortcut

  ReadRegStr $0 HKCU "${LEGACY_UNINSTKEY}" "InstallLocation"
  StrCpy $1 $0 1
  ${If} $1 == '"'
    StrCpy $0 $0 -1 1
  ${EndIf}

  ${If} $0 != ""
  ${AndIf} $0 != $INSTDIR
  ${AndIf} ${FileExists} "$0\uninstall.exe"
    StrCpy $2 0
    StrCpy $3 0
    ${If} ${FileExists} "$DESKTOP\${LEGACY_NAME}.lnk"
      StrCpy $2 1
    ${EndIf}
    ${If} ${FileExists} "$SMPROGRAMS\${LEGACY_NAME}.lnk"
      StrCpy $3 1
    ${EndIf}

    ; See src/legacy.rs. Non-zero: hooks still call the old executable, so keep it.
    StrCpy $1 1
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" migrate-legacy "$0"' $1
    ${If} $1 == 0
      ; `_?=` runs the uninstaller in place, so ExecWait really waits for it. It then
      ; cannot delete itself, which is done here. It also closes the old app.
      ExecWait '"$0\uninstall.exe" /S _?=$0' $1
      ReadRegStr $1 HKCU "${LEGACY_UNINSTKEY}" "InstallLocation"
      ${If} $1 == ""
        Delete "$0\${MAINBINARYNAME}.exe"
        Delete "$0\uninstall.exe"
        RMDir "$0"
        DeleteRegKey HKCU "${MANUKEY}\${LEGACY_NAME}"
        ; The template skips shortcuts when updating.
        ${If} $2 = 1
        ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
          CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
          !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
        ${EndIf}
        ${If} $3 = 1
        ${AndIfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
          CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
          !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}

  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend
