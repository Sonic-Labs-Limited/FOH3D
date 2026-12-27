@echo off
title FOH3D
cd /d "%~dp0"
set "PY=%LocalAppData%\Programs\Python\Python312\python.exe"
if exist "%PY%" ("%PY%" serve.py --open) else (py -3 serve.py --open)
if errorlevel 1 pause
