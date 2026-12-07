# Servidor MCP: Activity Tracking API (Node.js, TypeScript & Podman)

Servidor oficial compatible con el **Model Context Protocol (MCP)** para integrar asistentes de inteligencia artificial en VS Code (GitHub Copilot) y Claude Desktop con el sistema institucional **Activity Tracking API** (`http://10.200.1.25:5100`).

Soporta despliegue **Centralizado en Contenedor Podman (Transporte HTTP/SSE Multi-Usuario)** y ejecución local por **Stdio**.

---

## 🏗️ Arquitectura de Despliegue Centralizado (Podman)

```mermaid
graph TD
    subgraph "Estaciones de Trabajo (VS Code / Claude Desktop)"
        UserA["Desarrollador 1<br/>VS Code Copilot<br/>Header: adrian.garcia"]
        UserB["Desarrollador 2<br/>Claude Desktop (.mcpb)<br/>Header: brayan.vazquez"]
        UserN["Desarrollador N...<br/>Copilot / Claude<br/>Header: usuario.n"]
    end

    subgraph "Servidor Central Institucional (Podman Container)"
        SSE["Endpoints SSE / Messages<br/>http://10.185.1.2:3333"]
        Middleware["Auth Middleware & Session Isolation<br/>(AsyncLocalStorage)"]
        Dispatcher["MCP Router & Tool Handler<br/>(69 Tools Activas)"]

        SSE --> Middleware
        Middleware --> Dispatcher
    end

    subgraph "Red Institucional Backend"
        API["Activity Tracking REST API<br/>http://10.200.1.25:5100"]
        Dispatcher -->|JWT Token Per-User| API
    end
```

---

## 🌟 Características Principales

1. **Transporte Dual (SSE + Stdio):**
   - **HTTP/SSE (`/sse` y `/messages`):** Servicio centralizado multi-usuario en puerto `3333`.
   - **Stdio:** Modo de compatibilidad para CLI y desarrollo offline.
2. **Aislamiento Multi-Usuario en Memoria (`AsyncLocalStorage`):**
   - El servidor no almacena contraseñas en archivos `.env` ni variables de entorno del contenedor.
   - Cada cliente puede enviar un token de acceso personal mediante `Authorization: Bearer <token>`.
   - `X-Auth-Username` y `X-Auth-Password` se mantienen únicamente por compatibilidad heredada.
   - Los tokens JWT se generan y aíslan por sesión de usuario, eliminando colisiones en llamadas concurrentes.
3. **Cero Polución en Producción:**
   - **Prioridad de Solo Lectura:** Endpoints `GET` para Work Items de Sprints, Actividades, Reuniones y Métricas.
   - **Modo Dry-Run:** Todas las mutaciones (`POST`, `PUT`, `PATCH`) se interceptan y validan sin afectar la base de datos productiva cuando `DRY_RUN_MODE=true`.
4. **Motor de Inferencia Semántica NLP:** Traduce solicitudes en lenguaje natural a identificadores institucionales exactos (`projectId`, `serviceId`, `productId`, `responsibleId`).

---

## ⚡ Instalación Rápida en VS Code (1 Clic, sin Node ni Podman)

Conéctate directamente al servidor centralizado por **HTTP/SSE** sin clonar el repositorio ni instalar dependencias locales:

👉 **[Instalar Activity Tracking MCP en VS Code](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22activity-tracking%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22http%3A%2F%2F10.200.1.103%3A3333%2Fsse%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AACTIVITY_TRACKING_TOKEN%7D%22%7D%7D)**

1. **Define tu token una sola vez** como variable de entorno de usuario (sin guardarlo en texto plano en `mcp.json`) y reinicia VS Code:
   - **CMD (Símbolo del sistema):**
     ```cmd
     setx ACTIVITY_TRACKING_TOKEN "TU_TOKEN_PERSONAL"
     ```
   - **PowerShell:**
     ```powershell
     [Environment]::SetEnvironmentVariable("ACTIVITY_TRACKING_TOKEN", "TU_TOKEN_PERSONAL", "User")
     ```
2. Haz clic en el enlace superior para instalar el servidor `activity-tracking` en VS Code.

### Configuración para Antigravity y Codex (mismo servidor SSE)

- **Antigravity** (`~/.gemini/antigravity/mcp_config.json` o desde el panel **MCP Servers**):

```json
{
  "mcpServers": {
    "activity-tracking": {
      "serverUrl": "http://10.200.1.103:3333/sse",
      "headers": {
        "Authorization": "Bearer ${env:ACTIVITY_TRACKING_TOKEN}"
      }
    }
  }
}
```

- **Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.activity-tracking]
url = "http://10.200.1.103:3333/sse"

[mcp_servers.activity-tracking.http_headers]
Authorization = "Bearer ${env:ACTIVITY_TRACKING_TOKEN}"
```

---

## 🐳 Comandos de Podman (Construcción y Despliegue)

### 1. Construir la imagen:

```bash
podman build -t mcp-activity-tracking:latest .
```

### 2. Ejecutar el contenedor:

```bash
podman run -d \
  --name mcp-activity-tracking-server \
  --restart=always \
  -p 3333:3333 \
  --env-file .env \
  -e MCP_TRANSPORT=sse \
  -e PORT=3333 \
  -e HOST=:: \
  -e DRY_RUN_MODE=false \
  mcp-activity-tracking:latest
```

### 3. Verificar salud del servicio:

```bash
curl http://localhost:3333/health
```

Respuesta esperada:

```json
{
  "status": "ok",
  "server": "activity-tracking-mcp-server",
  "transport": "sse",
  "activeSessions": 0,
  "uptimeSeconds": 45,
  "dryRunMode": false,
  "apiBaseUrl": "http://10.200.1.25:5100"
}
```

### Actualizar y reiniciar con doble clic (Windows)

Desde la raíz del repositorio, ejecute `actualizar-mcp-activity-tracking.cmd`.
El script valida la ubicación, actualiza con `git pull --ff-only`, detiene y
remueve el contenedor anterior, reconstruye la imagen y crea el contenedor con
`--restart=always`, transporte SSE y `DRY_RUN_MODE=false`. Si existe `.env`,
también lo carga de forma opcional; no es obligatorio porque la autenticación
principal llega por sesión mediante `Authorization: Bearer`.
El contenedor se inicia escuchando en `0.0.0.0` para facilitar el acceso IPv4
desde Windows/Podman. La validación interna de `/health` es la fuente principal;
si el host no puede acceder al puerto publicado pero el servicio responde
dentro del contenedor, el script muestra una advertencia y no marca el
despliegue como fallido.
También espera que el contenedor esté `running` y valida primero
`http://127.0.0.1:3333/health` desde dentro del contenedor con `podman exec`
(`wget`, disponible en Alpine). Si `curl.exe` está disponible, después valida
el puerto publicado desde el host con timeouts explícitos y conserva el error
del último intento para el diagnóstico. No depende del estado `healthy` de
Podman, ya que algunos entornos OCI ignoran `HEALTHCHECK`.

Si existe `.env`, debe estar creado previamente; el script no lo modifica ni
imprime su contenido. Ante cualquier error el script se detiene, muestra el
motivo y pausa la ventana para facilitar la revisión. La salida está organizada
por etapas, con encabezados, mensajes de estado y un bloque de diagnóstico con
los últimos logs del contenedor cuando la validación falla.

---

## 🛠️ Desarrollo Local y Pruebas Automatizadas

```bash
# Compilar TypeScript a JavaScript (dist/)
npm run build

# Prueba de simulación Dry-Run (69 herramientas) y pruebas unitarias offline
npm run test:unit
npm run test:dryrun

# Prueba de integración Stdio JSON-RPC
npm run test:stdio

# Prueba de concurrencia multi-usuario SSE
npm run test:sse
```

---

## 📋 Guía de Instalación

- Consulta la guía detallada de configuración en [INSTALACION.md](./INSTALACION.md) para **VS Code** y **Claude Desktop** (mediante `.mcpb`).

## Publicacion automatica del paquete MCPB

El workflow `.github/workflows/publish-mcpb.yml` se ejecuta en cada push a `main` o `master`.
Compila el servidor, genera el manifiesto con las herramientas actuales y publica
un paquete `activity-tracking.mcpb` en el Release `mcpb-latest`.

El repositorio está disponible en [github.com/BasherMX/MCP_ActivityTracking](https://github.com/BasherMX/MCP_ActivityTracking).

El paquete se puede descargar desde:

```text
https://github.com/BasherMX/MCP_ActivityTracking/releases/download/mcpb-latest/activity-tracking.mcpb
```

Descarga ese archivo y arrastralo a Claude Desktop en Settings > Extensions.
El workflow requiere que GitHub Actions tenga permiso `Read and write permissions`
para contenidos del repositorio. Tambien se puede ejecutar manualmente desde
Actions > Build and publish MCPB.

Para generar el paquete localmente:

```bash
npm ci
npm run package:mcpb
```
