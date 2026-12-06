@echo off
rem Stops the local development database.
"%~dp0pgsql\bin\pg_ctl.exe" -D "%~dp0pgdata" stop -m fast
pause
