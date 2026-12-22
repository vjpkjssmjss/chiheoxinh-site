@echo off
chcp 65001 >nul
title Mo xem thu website chiheoxinh.com
cd /d "%~dp0"
echo Dang mo website chiheoxinh.com tai http://127.0.0.1:8765/ ...
start "" "http://127.0.0.1:8765/"
python -m http.server 8765 --bind 127.0.0.1
