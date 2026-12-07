@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title Activity Tracking MCP - Actualizador
color 0B

rem Este script debe ejecutarse desde cualquier ubicación mediante doble clic.
rem %~dp0 apunta a la raíz del repositorio donde está este archivo.
set "REPOSITORY_DIR=%~dp0"
set "CONTAINER_NAME=mcp-activity-tracking-server"
set "IMAGE_NAME=mcp-activity-tracking:latest"

echo.
echo ============================================================
echo        ACTIVITY TRACKING MCP - ACTUALIZADOR WINDOWS
echo ============================================================
echo.
echo [INFO] Repositorio: %REPOSITORY_DIR%
echo [INFO] Contenedor:  %CONTAINER_NAME%
echo [INFO] Imagen:      %IMAGE_NAME%
echo.

pushd "%REPOSITORY_DIR%" >nul 2>&1
if errorlevel 1 goto :fail_location

if not exist ".git\" (
    call :error "La ubicación no parece ser la raíz de un repositorio Git."
    goto :fail
)
if not exist "Dockerfile" (
    call :error "No se encontró Dockerfile en la raíz del repositorio."
    goto :fail
)
set "ENV_FILE_ARGS="
if exist ".env" (
    set "ENV_FILE_ARGS=--env-file .env"
    call :info "Se usará .env para variables locales del contenedor."
) else (
    call :info "No se encontró .env. Se usará la autenticación enviada por el cliente MCP."
)

where git >nul 2>&1
if errorlevel 1 (
    call :error "Git no está disponible en PATH."
    goto :fail
)
where podman >nul 2>&1
if errorlevel 1 (
    call :error "Podman no está disponible en PATH."
    goto :fail
)
where curl.exe >nul 2>&1
if errorlevel 1 (
    call :error "curl.exe no está disponible para validar el endpoint de salud."
    goto :fail
)

call :section "1/6" "Actualizando el repositorio"
git pull --ff-only
if errorlevel 1 (
    call :error "No fue posible actualizar el repositorio. No se modificó el contenedor."
    goto :fail
)

call :section "2/6" "Deteniendo el contenedor %CONTAINER_NAME% si existe"
podman container exists "%CONTAINER_NAME%" >nul 2>&1
if not errorlevel 1 (
    podman stop "%CONTAINER_NAME%" >nul 2>&1
    if errorlevel 1 (
        call :error "No fue posible detener el contenedor existente."
        goto :fail
    )
    call :section "3/6" "Removiendo el contenedor anterior"
    podman rm "%CONTAINER_NAME%" >nul 2>&1
    if errorlevel 1 (
        call :error "No fue posible remover el contenedor anterior."
        goto :fail
    )
) else (
    call :section "3/6" "No había un contenedor anterior para remover"
)

call :section "4/6" "Construyendo la imagen %IMAGE_NAME%"
podman build -t "%IMAGE_NAME%" .
if errorlevel 1 (
    call :error "Falló la construcción de la imagen."
    goto :fail
)

call :section "5/6" "Iniciando el contenedor"
podman run -d --name "%CONTAINER_NAME%" --restart=always -p 3333:3333 %ENV_FILE_ARGS% -e MCP_TRANSPORT=sse -e PORT=3333 -e HOST=:: -e DRY_RUN_MODE=false "%IMAGE_NAME%"
if errorlevel 1 (
    call :error "Falló el inicio del contenedor."
    goto :fail
)

call :section "6/6" "Validando estado y endpoint de salud"
set /a HEALTH_ATTEMPTS=0
:health_check
set "CONTAINER_STATUS="
for /f "delims=" %%S in ('podman inspect --format "{{.State.Status}}" "%CONTAINER_NAME%" 2^>nul') do set "CONTAINER_STATUS=%%S"

if /i not "%CONTAINER_STATUS%"=="running" (
    call :error "El contenedor no está en ejecución. Estado: %CONTAINER_STATUS%"
    echo.
    call :diagnostic
    goto :fail
)

rem OCI puede ignorar HEALTHCHECK; la validación real se hace contra /health.
curl.exe --fail --silent --show-error --connect-timeout 2 --max-time 5 http://127.0.0.1:3333/health >nul 2>&1
if not errorlevel 1 goto :health_ok

set /a HEALTH_ATTEMPTS+=1
if %HEALTH_ATTEMPTS% GEQ 15 (
    call :error "/health no respondió correctamente dentro del tiempo esperado."
    echo.
    call :diagnostic
    goto :fail
)
timeout /t 2 /nobreak >nul
goto :health_check

:health_ok
echo.
echo ============================================================
call :success "MCP Activity Tracking actualizado y ejecutándose correctamente."
call :success "El archivo .env, si existía, no fue modificado ni mostrado."
echo ============================================================
popd
pause
exit /b 0

:fail_location
call :error "No fue posible acceder a la carpeta del script: %REPOSITORY_DIR%"
pause
exit /b 1

:fail
echo.
call :error "Operación detenida. Revise el mensaje anterior."
call :info "La ventana permanecerá abierta para facilitar la revisión."
popd >nul 2>&1
pause
exit /b 1

:section
echo.
echo ------------------------------------------------------------
echo [%~1] %~2
echo ------------------------------------------------------------
exit /b 0

:info
echo [INFO] %~1
exit /b 0

:success
echo [ OK ] %~1
exit /b 0

:error
echo [ERROR] %~1
exit /b 0

:diagnostic
echo [DIAGNOSTICO] Estado y puertos del contenedor:
podman ps -a --filter "name=%CONTAINER_NAME%" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
echo.
echo [DIAGNOSTICO] Ultimos logs del contenedor:
echo ------------------------------------------------------------
podman logs --tail 80 "%CONTAINER_NAME%"
echo ------------------------------------------------------------
exit /b 0
