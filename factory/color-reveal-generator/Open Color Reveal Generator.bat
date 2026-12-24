@echo off
setlocal
set "FACTORY_ROOT=D:\KIDS\factory"
set "GENERATOR_DIR=%~dp0"
set "SCRIPT=%GENERATOR_DIR%color-reveal-generator.mjs"
set "PICKER=%GENERATOR_DIR%Select-files.ps1"

if not exist "%SCRIPT%" (
  echo ERROR: color-reveal-generator.mjs not found.
  pause
  exit /b 1
)
if not exist "%PICKER%" (
  echo ERROR: Select-files.ps1 not found.
  pause
  exit /b 1
)
if not exist "%FACTORY_ROOT%\node_modules\sharp" (
  echo ERROR: sharp not found in D:\KIDS\factory\node_modules.
  pause
  exit /b 1
)
if not exist "%FACTORY_ROOT%\tools\h264writer.cs" (
  echo ERROR: tools\h264writer.cs not found in D:\KIDS\factory.
  pause
  exit /b 1
)

powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%PICKER%"
if errorlevel 1 (
  echo.
  echo Generator did not finish. See the error above.
  pause
)
endlocal
