@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo DigitalOcean Controller - Windows kurulum paketi olusturuluyor...
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [HATA] Node.js bulunamadi. https://nodejs.org adresinden kurun.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Bagimliliklar yukleniyor...
  call npm install
  if errorlevel 1 (
    echo npm install basarisiz.
    pause
    exit /b 1
  )
)

call npm run dist:win
if errorlevel 1 (
  echo Paketleme basarisiz.
  pause
  exit /b 1
)

echo.
echo Tamam.
echo Kurulum dosyasi:
echo   release\DigitalOcean Controller-1.0.0-Setup.exe
echo.
echo Bu Setup.exe dosyasini USB / Drive / e-posta ile baska bilgisayarlara kopyalayip
echo cift tiklayarak kurabilirsiniz. Node.js gerekmez.
echo.
explorer "%~dp0release"
pause
