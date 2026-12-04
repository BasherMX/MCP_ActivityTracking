# Guia de instalacion del MCP Activity Tracking

## VS Code

El mecanismo recomendado es un token de acceso personal:

1. Abre la pestaña de usuario.
2. Entra a **Tokens de acceso personal**.
3. Escribe un nombre y genera el token.
4. Copialo inmediatamente.
5. Configura `ACTIVITY_TRACKING_TOKEN` como variable de entorno.
6. Reinicia VS Code.
7. Instala el servidor desde:

[Instalar Activity Tracking MCP en VS Code](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22activity-tracking%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22http%3A%2F%2F10.200.1.103%3A3333%2Fsse%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AACTIVITY_TRACKING_TOKEN%7D%22%7D%7D)

PowerShell persistente:

```powershell
[Environment]::SetEnvironmentVariable(
    "ACTIVITY_TRACKING_TOKEN",
    "TU_TOKEN_PERSONAL",
    "User"
)
```

CMD persistente:

```cmd
setx ACTIVITY_TRACKING_TOKEN "TU_TOKEN_PERSONAL"
```

La configuracion manual utiliza:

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

Ejecuta `MCP: List Servers` desde la paleta de comandos y pulsa **Start**.

## Claude Desktop

El paquete MCPB sigue disponible en:

[Descargar activity-tracking.mcpb](https://github.com/BasherMX/MCP_ActivityTracking/releases/download/mcpb-latest/activity-tracking.mcpb)

La configuracion de credenciales debe utilizar el mecanismo de token soportado
por la version instalada del paquete. No guardes contraseñas institucionales en
archivos de configuracion.

## Solucion de problemas

- Reinicia VS Code despues de configurar la variable.
- Comprueba el endpoint `/health` desde una terminal con acceso institucional.
- Un error `401 Unauthorized` indica token invalido, revocado o sin permisos.
- Revoca y genera un token nuevo desde **Pestaña de usuario > Tokens de acceso
  personal** cuando el token se exponga.
