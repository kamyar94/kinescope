@echo off
rem Starts the Kinesync server in its own minimised window (if it is not running yet) and opens the app.
rem Install the app from the browser's address bar the first time; afterwards open it from the Start menu.
set PY=D:\Caches\venvs\instanthmr_quest3\Scripts\python.exe
if not exist "%PY%" set PY=python
start "Kinesync" /min "%PY%" "%~dp0kinesync.py" --open
