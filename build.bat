@echo off
rem Builds Wick and puts the new exe next to the old one in the outputs folder.
cd /d "%~dp0"
title Building Wick

echo Closing Wick if it is running...
taskkill /im "Wick HD.exe" /f >nul 2>&1
taskkill /im "wick.exe" /f >nul 2>&1

echo.
echo Building. The first time takes several minutes.
call npm install || goto failed
call npm run build || goto failed

if not exist "..\..\outputs" mkdir "..\..\outputs"
copy /y "src-tauri\target\release\wick.exe" "..\..\outputs\Wick HD.exe" >nul || goto failed

echo.
echo Done. The new app is at:
echo   %~dp0..\..\outputs\Wick HD.exe
echo.
pause
exit /b 0

:failed
echo.
echo The build did not finish. Scroll up to see the first error.
echo.
pause
exit /b 1
