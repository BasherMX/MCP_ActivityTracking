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
        Dispatcher["MCP Router & Tool Handler<br/>(34 Tools Activas)"]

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
   - Cada cliente envía sus credenciales dinámicas en encabezados `X-Auth-Username` y `X-Auth-Password`.
   - Los tokens JWT se generan y aíslan por sesión de usuario, eliminando colisiones en llamadas concurrentes.
3. **Cero Polución en Producción:**
   - **Prioridad de Solo Lectura:** Endpoints `GET` para Work Items de Sprints, Actividades, Reuniones y Métricas.
   - **Modo Dry-Run:** Todas las mutaciones (`POST`, `PUT`, `PATCH`) se interceptan y validan sin afectar la base de datos productiva cuando `DRY_RUN_MODE=true`.
4. **Motor de Inferencia Semántica NLP:** Traduce solicitudes en lenguaje natural a identificadores institucionales exactos (`projectId`, `serviceId`, `productId`, `responsibleId`).

---

## ⚡ Instalación Rápida en VS Code (1 Clic, sin Node ni Podman)

Conéctate directamente al servidor centralizado por **HTTP/SSE** sin clonar el repositorio ni instalar dependencias locales:

👉 **[Instalar Activity Tracking MCP en VS Code](https://vscode.dev/redirect/mcp/install?name=activity-tracking&config=%7B%22name%22%3A%22activity-tracking%22%2C%22type%22%3A%22sse%22%2C%22url%22%3A%22http%3A%2F%2F10.200.1.103%3A3333%2Fsse%22%2C%22headers%22%3A%7B%22X-Auth-Username%22%3A%22%24%7Binput%3Aauth_username%7D%22%2C%22X-Auth-Password%22%3A%22%24%7Binput%3Aauth_password%7D%22%7D%2C%22inputs%22%3A%5B%7B%22id%22%3A%22auth_username%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22Usuario%20de%20Activity%20Tracking%20(ej.%20nombre.apellido)%22%2C%22password%22%3Afalse%7D%2C%7B%22id%22%3A%22auth_password%22%2C%22type%22%3A%22promptString%22%2C%22description%22%3A%22Contrase%C3%B1a%20de%20Activity%20Tracking%22%2C%22password%22%3Atrue%7D%5D%7D)**

1. Al hacer clic, el navegador abrirá **Visual Studio Code** y te pedirá confirmar la instalación del servidor `activity-tracking`.
2. Al iniciar el servidor, VS Code abrirá automáticamente un **formulario emergente** para ingresar tu **usuario** y **contraseña** (oculta) de Activity Tracking, enviándolos de forma segura en los encabezados `X-Auth-Username` y `X-Auth-Password`.

### Configuración para Antigravity y Codex (mismo servidor SSE)

- **Antigravity** (`~/.gemini/antigravity/mcp_config.json` o desde el panel **MCP Servers**):

```json
{
  "mcpServers": {
    "activity-tracking": {
      "serverUrl": "http://10.200.1.103:3333/sse",
      "headers": {
        "X-Auth-Username": "tu.usuario",
        "X-Auth-Password": "tu_password"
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
X-Auth-Username = "tu.usuario"
X-Auth-Password = "tu_password"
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
  -p 3333:3333 \
  --restart=always \
  -e DRY_RUN_MODE=true \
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
  "dryRunMode": true,
  "apiBaseUrl": "http://10.200.1.25:5100"
}
```

---

## 🛠️ Desarrollo Local y Pruebas Automatizadas

```bash
# Compilar TypeScript a JavaScript (dist/)
npm run build

# Prueba de simulación Dry-Run (23 herramientas)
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
