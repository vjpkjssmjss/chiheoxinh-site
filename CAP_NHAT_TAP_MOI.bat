@echo off
chcp 65001 >nul
title Dong bo tap phim moi cho chiheoxinh.com
cd /d "%~dp0"
echo ===================================================
echo   DANG DONG BO TAP PHIM MOI TU YOUTUBE...
echo ===================================================
python -X utf8 scripts\sync_youtube.py
echo.
echo Hoan tat! Ban co the mo web hoac day len GitHub Pages.
pause
