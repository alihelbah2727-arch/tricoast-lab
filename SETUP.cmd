@echo off
rem ======================================================================
rem  Tri Coast OS + Test Lab: one-time setup on a new Windows PC.
rem  Double-click this file. It checks what is missing, installs it, then
rem  starts everything (database, app, Test Lab).
rem  "SETUP.cmd /check" only reports what it would do and installs nothing.
rem ======================================================================
setlocal EnableExtensions EnableDelayedExpansion
title Tri Coast - setup
set "ROOT=%~dp0"
set "CHECKONLY="
if /i "%~1"=="/check" set "CHECKONLY=1"
set "PROBLEMS=0"

echo.
echo  Tri Coast OS + Test Lab - setup
echo  Folder: %ROOT%
if defined CHECKONLY echo  CHECK ONLY: nothing will be installed or started.
echo.

rem ---------------------------------------------------------------- 1. Windows
echo [1/5] Windows 64-bit
set "ARCH=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "ARCH=%PROCESSOR_ARCHITEW6432%"
if /i "%ARCH%"=="AMD64" (
  echo       OK
) else (
  echo       WARNING: this PC is %ARCH%. The project was built on 64-bit Intel/AMD Windows; parts may not run.
)

rem ---------------------------------------------------------------- 2. Node.js
echo [2/5] Node.js 24 or newer
call :nodemajor
if !NODEMAJOR! GEQ 24 (
  echo       OK - Node !NODEVER!
  goto vcredist
)
if !NODEMAJOR!==0 (echo       Not installed.) else (echo       Too old: Node !NODEVER!.)
if defined CHECKONLY (
  echo       Would install: Node.js 24 with winget.
  goto vcredist
)
call :needwinget || goto fail
echo       Installing Node.js 24 ... (a Windows prompt may ask for permission)
winget install --id OpenJS.NodeJS.24 -e --silent --accept-source-agreements --accept-package-agreements
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :nodemajor
if !NODEMAJOR! LSS 24 (
  echo       Node.js did not install. Install Node.js 24 from https://nodejs.org and run SETUP.cmd again.
  goto fail
)
echo       Installed - Node !NODEVER!

:vcredist
rem ---------------------------------------------------------------- 3. Database program
echo [3/5] Database program (PostgreSQL, included in the tools folder)
if not exist "%ROOT%tools\pgsql\bin\postgres.exe" (
  echo       MISSING: tools\pgsql\bin\postgres.exe - the zip was not fully extracted.
  goto fail
)
"%ROOT%tools\pgsql\bin\postgres.exe" --version >nul 2>&1
if not errorlevel 1 (
  echo       OK
  goto modules
)
echo       It needs the Microsoft Visual C++ runtime.
if defined CHECKONLY (
  echo       Would install: Microsoft Visual C++ 2015-2022 runtime with winget.
  goto modules
)
call :needwinget || goto fail
echo       Installing the Visual C++ runtime ...
winget install --id Microsoft.VCRedist.2015+.x64 -e --silent --accept-source-agreements --accept-package-agreements
"%ROOT%tools\pgsql\bin\postgres.exe" --version >nul 2>&1
if errorlevel 1 (
  echo       The database program still does not run. Install "Visual C++ Redistributable x64" from Microsoft and run SETUP.cmd again.
  goto fail
)
echo       OK

:modules
rem ---------------------------------------------------------------- 4. App libraries
echo [4/5] App libraries (node_modules - downloaded on first setup)
if !NODEMAJOR! LSS 24 (
  echo       Skipped until Node.js is installed.
  goto ports
)
call :checkmods repo "require.resolve('vite/package.json'); require('pg')"
call :checkmods test-lab "require.resolve('../repo/server/runtime/register.mjs')"

:ports
rem ---------------------------------------------------------------- 5. Ports
echo [5/5] Ports 5432 (database), 5173 + 8787 (app), 5190 (Test Lab)
set "BUSY="
for %%P in (5432 5173 8787 5190) do (
  netstat -ano | findstr /r /c:":%%P .*LISTENING" >nul && set "BUSY=!BUSY! %%P"
)
if defined BUSY (
  echo       Already in use:!BUSY!
  echo       Fine if Tri Coast is already running. If another program uses them, close it first.
) else (
  echo       OK - all free
)

rem ---------------------------------------------------------------- AI (optional)
echo.
set "CLAUDEOK="
if defined CLAUDE_EXE if exist "%CLAUDE_EXE%" set "CLAUDEOK=1"
for /d %%D in ("%USERPROFILE%\.vscode\extensions\anthropic.claude-code-*") do if exist "%%D\resources\native-binary\claude.exe" set "CLAUDEOK=1"
if defined CLAUDEOK (
  echo  Optional AI buttons in the Test Lab: Claude Code found - they will use YOUR Claude account.
) else (
  echo  Optional: the Test Lab's AI buttons ^(Ask AI, Fix with AI, real-AI tests^) need Claude Code.
  echo  Install VS Code, add the "Claude Code" extension and sign in with your own Claude account.
  echo  Everything else works without it.
)
echo.

if defined CHECKONLY (
  echo Check finished. Problems found: !PROBLEMS!
  endlocal & exit /b 0
)
if !PROBLEMS! GTR 0 goto fail

echo Setup done. Starting everything ...
echo.
call "%ROOT%tools\start-all.cmd"
endlocal & exit /b 0

rem ======================================================================
:nodemajor
set "NODEMAJOR=0"
set "NODEVER="
for /f "delims=" %%v in ('node -p "process.versions.node" 2^>nul') do set "NODEVER=%%v"
if defined NODEVER for /f "tokens=1 delims=." %%m in ("!NODEVER!") do set "NODEMAJOR=%%m"
exit /b 0

:needwinget
where winget >nul 2>&1 && exit /b 0
echo       winget (Windows' app installer) was not found. Update "App Installer" from the Microsoft Store,
echo       or install the missing item by hand, then run SETUP.cmd again.
exit /b 1

:checkmods
rem %1 = folder, %2 = a quick node check that the libraries load
pushd "%ROOT%%~1"
node -e "%~2" >nul 2>&1
if not errorlevel 1 (
  echo       %~1: OK
  popd & exit /b 0
)
if defined CHECKONLY (
  echo       %~1: libraries missing or broken - would run "npm ci" ^(needs internet^).
  popd & exit /b 0
)
echo       %~1: installing the app libraries with "npm ci" ^(needs internet, a few minutes^) ...
call npm ci
node -e "%~2" >nul 2>&1
if errorlevel 1 (
  echo       %~1: still broken after npm ci.
  set /a PROBLEMS+=1
)
popd & exit /b 0

:fail
echo.
echo Setup stopped. Fix the item above and run SETUP.cmd again.
pause
endlocal & exit /b 1
