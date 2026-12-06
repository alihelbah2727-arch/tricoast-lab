@echo off
rem Stops the Test Lab (5190), the Tri Coast app (5173 and its API on 8787) and the local database.
setlocal
for %%P in (5190 5173 8787) do (
  for /f "tokens=5" %%I in ('netstat -ano ^| findstr /r /c:"127.0.0.1:%%P .*LISTENING"') do (
    echo Stopping port %%P - process %%I
    taskkill /PID %%I /T /F >nul 2>&1
  )
)
"%~dp0pgsql\bin\pg_ctl.exe" -D "%~dp0pgdata" status >nul 2>&1
if not errorlevel 1 "%~dp0pgsql\bin\pg_ctl.exe" -D "%~dp0pgdata" stop -m fast
echo.
echo Everything is stopped.
"%SystemRoot%\System32\timeout.exe" /t 5 >nul
endlocal
