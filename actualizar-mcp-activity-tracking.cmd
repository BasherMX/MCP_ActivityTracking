@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem Este script debe ejecutarse desde cualquier ubicación mediante doble clic.
rem %~dp0 apunta a la raíz del repositorio donde está este archivo.
set "REPOSITORY_DIR=%~dp0"
set "CONTAINER_NAME=mcp-activity-tracking-server"
set "IMAGE_NAME=mcp-activity-tracking:latest"

pushd "%REPOSITORY_DIR%" >nul 2>&1
if errorlevel 1 goto :fail_location

if not exist ".git\" (
    echo [ERROR] La ubicación no parece ser la raíz de un repositorio Git.
    goto :fail
)
if not exist "Dockerfile" (
    echo [ERROR] No se encontró Dockerfile en la raíz del repositorio.
    goto :fail
)
set "ENV_FILE_ARGS="
if exist ".env" (
    set "ENV_FILE_ARGS=--env-file .env"
    echo [INFO] Se usará .env para variables locales del contenedor.
) else (
    echo [INFO] No se encontró .env. El contenedor usará las variables del cliente MCP.
)

where git >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Git no está disponible en PATH.
    goto :fail
)
where podman >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Podman no está disponible en PATH.
    goto :fail
)
where curl.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] curl.exe no está disponible para validar el endpoint de salud.
    goto :fail
)

echo [1/6] Actualizando el repositorio con git pull --ff-only...
git pull --ff-only
if errorlevel 1 (
    echo [ERROR] No fue posible actualizar el repositorio. No se modificó el contenedor.
    goto :fail
)

echo [2/6] Deteniendo el contenedor %CONTAINER_NAME% si existe...
podman container exists "%CONTAINER_NAME%" >nul 2>&1
if not errorlevel 1 (
    podman stop "%CONTAINER_NAME%" >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] No fue posible detener el contenedor existente.
        goto :fail
    )
    echo [3/6] Removiendo el contenedor anterior...
    podman rm "%CONTAINER_NAME%" >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] No fue posible remover el contenedor anterior.
        goto :fail
    )
) else (
    echo [3/6] No había un contenedor anterior para remover.
)

echo [4/6] Construyendo la imagen %IMAGE_NAME%...
podman build -t "%IMAGE_NAME%" .
if errorlevel 1 (
    echo [ERROR] Falló la construcción de la imagen.
    goto :fail
)

echo [5/6] Iniciando el contenedor...
podman run -d --name "%CONTAINER_NAME%" --restart=always -p 3333:3333 %ENV_FILE_ARGS% -e MCP_TRANSPORT=sse -e PORT=3333 -e HOST=:: -e DRY_RUN_MODE=false "%IMAGE_NAME%"
if errorlevel 1 (
    echo [ERROR] Falló el inicio del contenedor.
    goto :fail
)

echo [6/6] Validando estado running y endpoint de salud...
set /a HEALTH_ATTEMPTS=0
:health_check
set "CONTAINER_STATUS="
for /f "delims=" %%S in ('podman inspect --format "{{.State.Status}}" "%CONTAINER_NAME%" 2^>nul') do set "CONTAINER_STATUS=%%S"

if /i not "%CONTAINER_STATUS%"=="running" (
    echo [ERROR] El contenedor no está en ejecución. Estado: %CONTAINER_STATUS%
    goto :fail
)

rem OCI puede ignorar HEALTHCHECK; la validación real se hace contra /health.
curl.exe --fail --silent --show-error --connect-timeout 2 --max-time 5 http://127.0.0.1:3333/health >nul 2>&1
if not errorlevel 1 goto :health_ok

set /a HEALTH_ATTEMPTS+=1
if %HEALTH_ATTEMPTS% GEQ 15 (
    echo [ERROR] /health no respondió correctamente dentro del tiempo esperado.
    goto :fail
)
timeout /t 2 /nobreak >nul
goto :health_check

:health_ok
echo.
echo [OK] MCP Activity Tracking actualizado y ejecutándose correctamente.
echo [OK] El archivo .env, si existía, no fue modificado ni mostrado.
popd
pause
exit /b 0

:fail_location
echo [ERROR] No fue posible acceder a la carpeta del script: %REPOSITORY_DIR%
pause
exit /b 1

:fail
echo.
echo [ERROR] Operación detenida. Revise el mensaje anterior; no se continuará automáticamente.
popd >nul 2>&1
pause
exit /b 1
