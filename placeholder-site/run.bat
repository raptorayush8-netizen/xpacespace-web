@echo off
cd /d "%~dp0"
if not defined HOST set HOST=127.0.0.1
if not defined PORT set PORT=8160
if not defined ADMIN_PASSWORD set ADMIN_PASSWORD=admin123
echo Starting xpacespace site...
python server.py
