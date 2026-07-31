@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "EXE=%~dp0release\win-unpacked\DigitalOcean Controller.exe"
set "SETUP=%~dp0release\DigitalOcean Controller-1.0.0-Setup.exe"

if exist "%EXE%" (
  start "" "%EXE%"
  exit /b 0
)

if exist "%SETUP%" (
  echo Uygulama henuz acilabilir durumda degil.
  echo Kurulumu baslatiyorum: DigitalOcean Controller-1.0.0-Setup.exe
  start "" "%SETUP%"
  exit /b 0
)

echo [HATA] release klasorunde exe bulunamadi.
echo Once su komutu calistirin:
echo   npm run dist:win
echo.
pause
exit /b 1
