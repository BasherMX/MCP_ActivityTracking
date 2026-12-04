# Instalacion del MCP Activity Tracking en VS Code

Guia exclusiva para instalar Activity Tracking MCP en VS Code usando un token
de acceso personal. El token se envia como `Authorization: Bearer` y no se
guarda en `mcp.json`.

## 1. Generar el token

En el sistema Activity Tracking:

1. Abre la **pestaña de usuario**.
2. Selecciona **Tokens de acceso personal**.
3. Escribe un nombre descriptivo para el token.
4. Selecciona **Generar token**.
5. Copialo inmediatamente; normalmente solo se muestra una vez.

## 2. Configurar la variable de entorno

La variable recomendada es:

```text
ACTIVITY_TRACKING_TOKEN
```

### PowerShell

Persistente para el usuario actual:

```powershell
[Environment]::SetEnvironmentVariable(
    "ACTIVITY_TRACKING_TOKEN",
    "TU_TOKEN_PERSONAL",
    "User"
)
```

Solo para la ventana actual:

```powershell
$env:ACTIVITY_TRACKING_TOKEN = "TU_TOKEN_PERSONAL"
```

Validacion sin mostrar el secreto:

```powershell
$token = [Environment]::GetEnvironmentVariable(
    "ACTIVITY_TRACKING_TOKEN",
    "User"
)
if ([string]::IsNullOrWhiteSpace($token)) {
    Write-Error "ACTIVITY_TRACKING_TOKEN no esta configurada."
} else {
    Write-Host "ACTIVITY_TRACKING_TOKEN esta configurada."
}
```

### CMD

Persistente para el usuario actual:

```cmd
setx ACTIVITY_TRACKING_TOKEN "TU_TOKEN_PERSONAL"
```

Solo para la ventana actual:

```cmd
set "ACTIVITY_TRACKING_TOKEN=TU_TOKEN_PERSONAL"
```

Validacion sin mostrar el secreto:

```cmd
if defined ACTIVITY_TRACKING_TOKEN (
  echo ACTIVITY_TRACKING_TOKEN esta configurada.
) else (
  echo ACTIVITY_TRACKING_TOKEN no esta configurada.
)
```

Despues de usar `setx`, cierra y vuelve a abrir VS Code. No imprimas el valor
del token en la terminal, capturas, logs o tickets.

## 3. Instalar el servidor MCP

1. Reinicia VS Code despues de configurar la variable.
2. Abre el siguiente enlace:

   [Instalar Activity Tracking MCP en VS Code](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22activity-tracking%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22http%3A%2F%2F10.200.1.103%3A3333%2Fsse%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AACTIVITY_TRACKING_TOKEN%7D%22%7D%7D)

3. Confirma la apertura en VS Code.
4. Acepta la instalacion de `activity-tracking`.
5. Abre `Ctrl+Shift+P` y ejecuta `MCP: List Servers`.
6. Selecciona `activity-tracking` y pulsa **Start**.
7. En GitHub Copilot Chat, habilita las herramientas del servidor.

## 4. Configuracion manual

Desde `MCP: Open User Configuration`, agrega:

```json
{
  "servers": {
    "activity-tracking": {
      "type": "http",
      "url": "http://10.200.1.103:3333/sse",
      "headers": {
        "Authorization": "Bearer ${env:ACTIVITY_TRACKING_TOKEN}"
      }
    }
  }
}
```

Si ya existe `servers`, agrega solo la propiedad `activity-tracking`.

## 5. Compatibilidad heredada

`AUTH_USERNAME` y `AUTH_PASSWORD` se mantienen temporalmente para instalaciones
anteriores, pero estan deprecadas. Las nuevas instalaciones deben utilizar
`ACTIVITY_TRACKING_TOKEN`.

## 6. Seguridad y revocacion

- No guardes el token en el repositorio ni en `mcp.json`.
- No lo incluyas en comandos compartidos, capturas o logs.
- Genera un token distinto por usuario o dispositivo cuando sea posible.
- Si se expone, revocalo desde **Pestaña de usuario > Tokens de acceso personal**
  y genera uno nuevo.
