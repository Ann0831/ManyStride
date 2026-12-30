@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0..\.." || exit /b 1
call windows\launcher\runtime.cmd || goto setup_failed
set "extra="
if /i "%~1"=="--previous" set "extra=--previous"
if /i "%~1"=="--research" set "extra=--research"
"%MANYSTRIDE_NODE%" "windows\launcher\main.mjs" --mock %extra%
set "result=%ERRORLEVEL%"
popd
if not "%result%"=="0" (
  echo The workspace could not start. Check the error above.
  echo For setup help, ask ChatGPT or Codex. Remove personal paths and secrets first.
  echo To reuse the last successful build, run this launcher with --previous.
  pause
)
exit /b %result%

:setup_failed
popd
echo Automatic setup failed. Check your connection, disk space and folder permissions.
echo Install Node.js LTS with npm from https://nodejs.org/en/download/ and retry.
echo Ask ChatGPT or Codex for help with the error above. Remove personal paths and secrets first.
pause
exit /b 1
