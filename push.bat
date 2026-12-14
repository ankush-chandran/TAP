@echo off
cd /d "%~dp0"

if not exist "data\baseline" mkdir "data\baseline"
if not exist "data\places" mkdir "data\places"
if not exist "data\networks" mkdir "data\networks"
if not exist "data\scenarios" mkdir "data\scenarios"
if not exist "data\fnftp" mkdir "data\fnftp"
if not exist "data\live" mkdir "data\live"
if not exist "data\projects" mkdir "data\projects"
if not exist "data\pointclouds" mkdir "data\pointclouds"
if not exist "data\thesis" mkdir "data\thesis"

echo Scanning data folders and updating layers.json...
pushd site
node scripts/scan-data.mjs
popd

set "MSG=%~1"
if "%MSG%"=="" set "MSG=Update Atlas data and site"

git add .
git commit -m "%MSG%"
git push

echo.
echo Done! Wait ~1 minute and refresh your live website.