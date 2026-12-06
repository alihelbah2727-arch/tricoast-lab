@echo off
rem Starts the local development database (PostgreSQL 17, this PC only, port 5432).
rem Data lives in tools\pgdata. Log: tools\postgres.log
"%~dp0pgsql\bin\pg_ctl.exe" -D "%~dp0pgdata" -l "%~dp0postgres.log" -o "-c listen_addresses=127.0.0.1 -p 5432" start
pause
