@echo off
rem window.cmd HOME [herdr-app arguments]: the Herdr window of that home; without arguments it opens or comes forward.
set "HERDR_APP_HOME=%~1"
if "%~2"=="" (start "" herdr-app) else (herdr-app %2 %3)
