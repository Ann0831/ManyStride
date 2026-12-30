@echo off
rem Called inside the launcher's setlocal. Never modify the system PATH.
if defined MANYSTRIDE_NODE goto override
for %%N in (node.exe) do set "MANYSTRIDE_NODE=%%~$PATH:N"
if not defined MANYSTRIDE_NODE goto private
call :check
if not errorlevel 1 exit /b 0

:private
if not defined LOCALAPPDATA exit /b 1
if /i not "%PROCESSOR_ARCHITECTURE%"=="AMD64" if /i not "%PROCESSOR_ARCHITEW6432%"=="AMD64" (
  echo The automatic Node.js install requires Windows x64.
  exit /b 1
)
set "base=%LOCALAPPDATA%\ManyStride\node"
if not exist "%LOCALAPPDATA%\ManyStride" if exist "%LOCALAPPDATA%\Parallel\" set "base=%LOCALAPPDATA%\Parallel\node"
set "release=node-v24.24.0-win-x64"
set "MANYSTRIDE_NODE=%base%\%release%\node.exe"
if exist "%MANYSTRIDE_NODE%" goto check
rem Pin the archive to the official v24.24.0 SHASUMS256.txt.
set "expected=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
set "tools=%SystemRoot%\System32"
set "stage=%base%\.install-%RANDOM%-%RANDOM%-%RANDOM%"
mkdir "%stage%" || exit /b 1
echo Installing Node.js and npm in your user profile...
"%tools%\curl.exe" -q --fail --location --proto "=https" --proto-redir "=https" --connect-timeout 15 --max-time 240 --retry 2 --output "%stage%\node.zip" "https://nodejs.org/dist/v24.24.0/%release%.zip" || goto failed
"%tools%\certutil.exe" -hashfile "%stage%\node.zip" SHA256 > "%stage%\hash.txt" || goto failed
"%tools%\findstr.exe" /i /x "%expected%" "%stage%\hash.txt" >nul || (
  echo Node.js SHA-256 mismatch. Installation stopped.
  goto failed
)
"%tools%\tar.exe" -xf "%stage%\node.zip" --strip-components 1 -C "%stage%" || goto failed
if not exist "%stage%\node.exe" goto failed
if not exist "%stage%\node_modules\npm\bin\npm-cli.js" goto failed
rem Rename within the same volume. Never overwrite another launcher's runtime.
del /q "%stage%\node.zip" "%stage%\hash.txt" || goto failed
ren "%stage%" "%release%" && goto check
if not exist "%MANYSTRIDE_NODE%" goto failed
rd /s /q "%stage%"
goto check

:failed
rd /s /q "%stage%"
exit /b 1

:override
call :check
if not errorlevel 1 exit /b 0
echo Check MANYSTRIDE_NODE or unset it to allow automatic setup.
exit /b 1

:check
if not exist "%MANYSTRIDE_NODE%" exit /b 1
for %%N in ("%MANYSTRIDE_NODE%") do set "bin=%%~dpN"
"%MANYSTRIDE_NODE%" -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit(a>22 || a===22 && b>=12 || a===20 && b>=19 ? 0 : 1)" >nul 2>&1 || exit /b 1
if exist "%bin%node_modules\npm\bin\npm-cli.js" goto ready
for %%N in (npm.cmd) do if not "%%~$PATH:N"=="" goto ready
exit /b 1

:ready
set "PATH=%bin%;%PATH%"
exit /b 0
