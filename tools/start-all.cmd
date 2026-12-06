@echo off
rem Starts everything for local work after a PC restart:
rem   1. the local database (PostgreSQL, port 5432)
rem   2. the Tri Coast app (http://127.0.0.1:5173, its API on 8787)
rem   3. the Test Lab (http://127.0.0.1:5190)
rem Anything already running is left alone. Each app opens in its own window;
rem close that window (or run stop-all.cmd) to stop it.
setlocal
set "TOOLS=%~dp0"
set "ROOT=%~dp0.."
set "PGBIN=%TOOLS%pgsql\bin"

echo.
echo === 1/3  Database (port 5432)
"%PGBIN%\pg_isready.exe" -h 127.0.0.1 -p 5432 >nul 2>&1
if not errorlevel 1 (
  if exist "%TOOLS%pgdata\postmaster.pid" (
    echo     already running
  ) else (
    echo     WARNING: a different database program is already using port 5432.
    echo     Close it ^(for example another PostgreSQL^), then run this again.
    pause
    exit /b 1
  )
  goto app
)
rem Own minimised window: the database must keep a console of its own, or it stops when this window closes.
start "Tri Coast database - 5432 (keep open)" /min "%PGBIN%\pg_ctl.exe" -D "%TOOLS%pgdata" -l "%TOOLS%postgres.log" -o "-c listen_addresses=127.0.0.1 -p 5432" start
set /a tries=0
:waitdb
"%PGBIN%\pg_isready.exe" -h 127.0.0.1 -p 5432 >nul 2>&1
if not errorlevel 1 goto dbup
set /a tries+=1
if %tries% geq 30 goto dbfail
"%SystemRoot%\System32\timeout.exe" /t 1 /nobreak >nul
goto waitdb
:dbfail
echo     DID NOT START - see tools\postgres.log
pause
exit /b 1
:dbup
echo     started

:app

echo === 2/3  Tri Coast app (port 5173)
netstat -ano | findstr /r /c:"127.0.0.1:5173 .*LISTENING" >nul
if %errorlevel%==0 (
  echo     already running
) else (
  start "Tri Coast app - 5173" /d "%ROOT%\repo" cmd /k npm run dev:local
  echo     starting in its own window
)

echo === 3/3  Test Lab (port 5190)
netstat -ano | findstr /r /c:"127.0.0.1:5190 .*LISTENING" >nul
if %errorlevel%==0 (
  echo     already running
) else (
  start "Test Lab - 5190" /d "%ROOT%\test-lab" cmd /k npm start
  echo     starting in its own window
)

echo.
echo Waiting for the Test Lab to answer...
set /a tries=0
:waitlab
netstat -ano | findstr /r /c:"127.0.0.1:5190 .*LISTENING" >nul
if not errorlevel 1 goto labup
set /a tries+=1
if %tries% geq 45 goto done
"%SystemRoot%\System32\timeout.exe" /t 1 /nobreak >nul
goto waitlab
:labup
start "" http://127.0.0.1:5190/

:done
echo.
echo   Test Lab:  http://127.0.0.1:5190
echo   App:       http://127.0.0.1:5173
echo.
echo This window closes in 10 seconds.
"%SystemRoot%\System32\timeout.exe" /t 10 >nul
endlocal
