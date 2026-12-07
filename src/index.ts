#!/usr/bin/env node

import express, { Request, Response } from 'express';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { getToolDefinitions, handleToolCall } from './tools/index.js';
import { logger } from './utils/logger.js';
import { env } from './config/env.js';
import {
  UserSession,
  sessionManager,
  runInSession,
  getCurrentSession,
} from './services/session-context.js';
import { authManager } from './services/auth-manager.js';

const PACKAGE_VERSION = (() => {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return pkg.version || '1.0.19';
  } catch {
    return '1.0.19';
  }
})();

const SENSITIVE_ARG_KEYS = new Set([
  'fileContentBase64',
  'screenshotBase64',
  'password',
  'token',
  'authToken',
]);

function sanitizeArgsForLog(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sanitizeArgsForLog);
  }
  if (value && typeof value === 'object') {
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_ARG_KEYS.has(k)) {
        sanitized[k] = typeof v === 'string' ? `[REDACTED (${v.length} chars)]` : '[REDACTED]';
      } else {
        sanitized[k] = sanitizeArgsForLog(v);
      }
    }
    return sanitized;
  }
  return value;
}

const AGENT_INSTRUCTIONS = `INSTRUCCIONES OPERATIVAS PARA ASISTENTES DE IA — Activity Tracking MCP (DCMTIC)

Seguridad: toda operación de escritura (create/update/delete/advance/log/attach) respeta DRY_RUN_MODE del servidor (por defecto false). Si el usuario pide simular antes de aplicar cambios reales, o si deseas validar un flujo complejo sin escribir en producción, pasa dryRun: true.

1) IDENTIDAD DEL USUARIO ACTIVO Y ASIGNACIONES (REGLA FUNDAMENTAL):
   - Toda actividad, incidencia, registro de horas, avance de etapa, observación o reunión debe generarse y asignarse por defecto al usuario autenticado en la sesión activa. Omite 'responsibleId', 'responsibleName' y 'assignedToId' para que el sistema resuelva automáticamente la identidad del usuario logueado.
   - NUNCA asumas ni fijes un ID o responsable por omisión (en particular, NUNCA asumas ID 6 ni 'Brayan Vázquez').
   - ÚNICAMENTE asigna o crea algo para una persona distinta si el usuario logueado lo instruye explícitamente (ej. "asígnala a Adrián García" o "créale una actividad a Mariana").

2) REDACCIÓN Y TÍTULOS DE ACTIVIDADES:
   - No antepongas artificialmente verbos redundantes como "Desarrollar" si el usuario ya proporcionó una descripción estructurada del objetivo.
   - NUNCA trunques títulos con puntos suspensivos ("..."). Los títulos deben ser completos, concisos y profesionales.

3) AVANCE DE ETAPAS Y REGISTRO DE TRABAJO (REGLA ESTRICTA):
   - Al invocar track_advance_process_stage, el usuario debe describir qué hizo específicamente en esa etapa. Si no lo hace, SOLICÍTASELO explícitamente antes de ejecutar la acción.
   - Mejora la redacción del usuario dándole un tono técnico formal, claro y profesional antes de guardarlo en las notas de avance.
   - DISTRIBUCIÓN PONDERADA DEL TIEMPO: El tiempo no se asigna plano. En actividades con flujo por etapas:
     a) Etapas pasivas/recepción: 0.0 horas.
     b) Etapas de ejecución/desarrollo: 80% a 90% del tiempo total.
     c) Etapas de cierre/evidencia/notificación: 10% a 20% restante.

4) COLABORADORES EN ETAPAS (APOYO TOTAL VS PARCIAL):
   - Apoyo total en una etapa: usa track_add_stage_collaborator({ progressId, responsibleId }) para registrar formalmente al colaborador en la etapa.
   - Apoyo parcial en una etapa (ej. 15 minutos): registra las horas con track_log_work_hours indicando el stageProgressId y la bandera isSupport: true.

5) CICLO DE VIDA, ESTADO Y PROGRESO DE ACTIVIDADES (v3.11 - v3.13):
   - El Estado y el % de Progreso de una actividad NUNCA se editan a mano. El backend los calcula automáticamente:
     a) Al crear, la actividad nace automáticamente en estado 'Pending' (0% de avance).
     b) Al avanzar etapas (track_advance_process_stage), el estado pasa automáticamente a 'InProgress'.
     c) Para reportar avance de progreso %, envía 'progressDelta' (ej. +25 para sumar 25%, -10 para restar) en cada registro de tiempo por etapa con track_log_work_hours.
     d) REPARTO OBLIGATORIO DEL 100% DE PROGRESO: Si el usuario pide "avanzar las etapas" o registrar los tiempos de una actividad, debes repartir el 100% de avance entre el total de etapas o tiempos que vayas a registrar (o las que el usuario pida registrar), para que la actividad avance progresivamente hasta el 100%. Con track_advance_process_stage puedes usar 'autoDistributeProgress: true' o 'completeOnFinish: true' para que el conector distribuya el progreso faltante automáticamente.
     e) CONDICIÓN OBLIGATORIA PARA CERRAR ACTIVIDAD (REGLA ESTRICTA):
        Para poder cerrar una actividad (track_close_activity), DEBES asegurarte de que su porcentaje de avance esté ya estrictamente al 100%. NO puedes cerrarla si antes no está al 100%. Si la actividad tiene menos del 100%, el conector bloqueará el cierre; debes registrar antes el tiempo por etapa con su 'progressDelta' necesario hasta completar el 100%.
     f) Para cancelar una actividad en curso, usa track_cancel_activity (con motivo opcional). Cierra la etapa activa sin marcar la actividad como completada (status='Cancelled').
     g) Para reabrir una actividad completada o cancelada, usa track_reopen_activity (reabre la última etapa cerrada y regresa a InProgress/Pending).
     h) Para conocer la etapa activa en curso y su stageProgressId inmediato para registrar horas, usa track_get_current_process_stage.
     i) En observaciones (track_add_observation), el tipo 'Progreso' fue retirado y reemplazado por 'Resolución' para resolver bloqueadores.

6) REPORTES Y CAPACIDAD:
   - Para consultar el resumen diario real consolidado usa track_get_daily_report.
   - Para evaluar el balance de trabajo semanal/mensual usa track_get_capacity_workload (el porcentaje de captura debe mantenerse por encima del 60% de la capacidad esperada).

7) REPORTE DE FALLAS TÉCNICAS Y PROPUESTAS DE MEJORA (BUGS E IDEAS):
   - Para reportar bugs o errores del sistema usa track_report_app_issue (con type: 'Bug' —acepta 'Issue' como alias—, title, description, severity y captura opcional).
   - Para proponer nuevas funciones o mejoras institucionales usa track_submit_idea (o track_report_app_issue con type: 'Idea'), indicando title, description y opcionalmente captura de pantalla (screenshotBase64 o screenshotPath).

8) Catálogo de tipos: el valor correcto para "Diseño" es el literal "Desing" (typo oficial del backend).

9) VIGENCIA DEL TOKEN:
   - Si el usuario pregunta cuántos días le quedan a su token o cuándo caduca, consulta track_get_catalogs({ catalog: 'user' }) y responde usando el campo 'tokenExpiration'.
   - Si una respuesta de herramienta incluye un bloque [AVISO DE EXPIRACIÓN DE TOKEN], informa brevemente al usuario cuántos días le quedan para que renueve su token.

Ver docs/AI_AGENT_NOTES.md para el detalle completo y ejemplos.`;

/**
 * Fábrica de instancias de MCP Server.
 * En el SDK MCP oficial, cada transporte conectado requiere su propia instancia de Protocol/Server.
 */
export function createMcpServer(session?: UserSession): Server {
  const server = new Server(
    {
      name: 'activity-tracking-mcp-server',
      version: PACKAGE_VERSION,
    },
    {
      capabilities: {
        tools: {},
      },
      instructions: AGENT_INSTRUCTIONS,
    }
  );

  // 1. Registro del listado de herramientas
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    logger.debug('Solicitud ListToolsRequest recibida.');
    return {
      tools: getToolDefinitions(),
    };
  });

  // 2. Manejador de invocación de herramientas con aislamiento por sesión
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;
    logger.info(`Invocando herramienta MCP: '${name}'`);
    logger.debug(`Argumentos:`, JSON.stringify(sanitizeArgsForLog(args)));

    // Determinar la sesión de usuario activa
    const activeSession =
      session ||
      (extra?.sessionId ? sessionManager.getSession(extra.sessionId) : undefined) ||
      getCurrentSession();

    const executeCall = async () => {
      try {
        const result = await handleToolCall(name, args);
        logger.info(`Herramienta '${name}' ejecutada con éxito.`);

        const content: Array<{ type: 'text'; text: string }> = [
          {
            type: 'text' as const,
            text: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
          },
        ];

        const tokenWarn = authManager.shouldEmitTokenExpirationWarning();
        if (tokenWarn?.warningMessage) {
          content.push({
            type: 'text' as const,
            text: `\n[AVISO DE EXPIRACIÓN DE TOKEN]: ${tokenWarn.warningMessage} (Por favor avisa brevemente al usuario en tu respuesta).`,
          });
        }

        return { content };
      } catch (error: any) {
        logger.error(`Error ejecutando herramienta '${name}':`, error?.message || error);
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(
                {
                  error: true,
                  tool: name,
                  message: error?.message || 'Error desconocido al ejecutar la herramienta',
                  details: error?.response?.data || undefined,
                },
                null,
                2
              ),
            },
          ],
        };
      }
    };

    if (activeSession) {
      return await runInSession(activeSession, executeCall);
    } else {
      return await executeCall();
    }
  });

  return server;
}

// Mapa en memoria de transportes SSE y sus servidores asociados por sessionId
const transports = new Map<string, { transport: SSEServerTransport; server: Server }>();

/**
 * Extrae credenciales de usuario de las cabeceras HTTP o query params.
 */
interface RequestCredentials {
  username: string;
  password?: string;
  token?: string;
}

function extractCredentials(req: Request): RequestCredentials {
  const authorization = req.headers.authorization || '';
  const bearerToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const token = bearerToken || (req.headers['x-auth-token'] as string | undefined)?.trim();
  let username = (req.headers['x-auth-username'] as string) || (req.query.username as string) || '';
  if (token) {
    return { username: username.trim(), token };
  }
  let password = (req.headers['x-auth-password'] as string) || '';
  // Compatibilidad heredada: Basic Auth en Authorization header.
  if (!username && authorization.startsWith('Basic ')) {
    try {
      const b64 = authorization.slice(6).trim();
      const decoded = Buffer.from(b64, 'base64').toString('utf8');
      const colonIdx = decoded.indexOf(':');
      if (colonIdx !== -1) {
        username = decoded.substring(0, colonIdx);
        password = decoded.substring(colonIdx + 1);
      }
    } catch {
      // Ignorar fallo de decodificación
    }
  }

  return { username: username.trim(), password: password || undefined };
}

function tokenSessionKey(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function main() {
  // Determinar transporte según argumentos de línea de comandos o variable de entorno
  let transportMode = env.MCP_TRANSPORT;
  if (process.argv.includes('--stdio')) transportMode = 'stdio';
  if (process.argv.includes('--sse')) transportMode = 'sse';
  if (process.argv.includes('--both')) transportMode = 'both';

  logger.info('====================================================');
  logger.info('Iniciando Servidor MCP Activity Tracking Centralizado...');
  logger.info(`Modo de Transporte: ${transportMode.toUpperCase()}`);
  logger.info(`Endpoint API: ${env.API_BASE_URL}`);
  logger.info(`Modo Dry-Run: ${env.DRY_RUN_MODE ? 'ACTIVO (Seguro para Producción)' : 'INACTIVO'}`);
  logger.info(`Usuario institucional por defecto: ${env.AUTH_USERNAME || '(Autenticación por sesión activa)'}`);
  logger.info('====================================================');

  let httpServer: ReturnType<express.Express['listen']> | undefined;

  // Iniciar servidor HTTP/SSE si aplica
  if (transportMode === 'sse' || transportMode === 'both') {
    const app = express();
    app.set('trust proxy', true);
    app.use(express.json({ limit: '10mb' }));

    const cleanupTimer = setInterval(() => {
      sessionManager.cleanupInactiveSessions();
    }, 10 * 60 * 1000);
    cleanupTimer.unref();

    // 1. Endpoint de verificación de estado
    app.get('/health', (_req: Request, res: Response) => {
      res.json({
        status: 'ok',
        server: 'activity-tracking-mcp-server',
        version: PACKAGE_VERSION,
        transport: transportMode,
        activeSessions: sessionManager.getActiveCount(),
        sseTransports: transports.size,
        uptimeSeconds: Math.floor(process.uptime()),
        dryRunMode: env.DRY_RUN_MODE,
        apiBaseUrl: env.API_BASE_URL,
      });
    });

    // 2. Endpoint SSE para suscripción y establecimiento de canal
    const handleSseConnection = async (req: Request, res: Response) => {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const { username, password, token } = extractCredentials(req);
      logger.info(`Nueva conexión SSE desde ${clientIp} [Usuario solicitado: '${username || 'anónimo'}']`);

      try {
        const transport = new SSEServerTransport('/messages', res);
        const sessionId = transport.sessionId;

        const session = sessionManager.getOrCreateSession(sessionId, username, password, token);
        const server = createMcpServer(session);

        transports.set(sessionId, { transport, server });

        // Si se enviaron credenciales en el handshake, autenticar en segundo plano para precargar JWT
        if (token || (username && password)) {
          runInSession(session, async () => {
            try {
              const validToken = await authManager.getValidToken();
              if (validToken) {
                logger.info(`Sesión SSE ${sessionId} pre-autenticada con éxito para '${username}'.`);
              } else {
                logger.warn(`No se pudo pre-autenticar '${username}': no se obtuvo un token válido.`);
              }
            } catch (authErr: any) {
              logger.warn(`No se pudo pre-autenticar '${username}':`, authErr?.message);
            }
          });
        }

        // Keep-alive cada 25s para evitar que clientes como VS Code (undici) cierren el stream por Body Timeout (5 min)
        const keepAliveTimer = setInterval(() => {
          if (!res.writableEnded) {
            res.write(': keepalive\n\n');
          }
        }, 25_000);

        transport.onclose = () => {
          clearInterval(keepAliveTimer);
          logger.info(`Conexión SSE cerrada para sesión: ${sessionId}`);
          transports.delete(sessionId);
          sessionManager.deleteSession(sessionId);
        };

        res.on('close', () => {
          clearInterval(keepAliveTimer);
        });

        await server.connect(transport);
        logger.info(`Canal SSE activo y registrado [sessionId: ${sessionId}]`);
      } catch (error: any) {
        logger.error('Error al establecer conexión SSE:', error);
        if (!res.headersSent) {
          res.status(500).send('Error establishing SSE stream');
        }
      }
    };

    // 2. Transporte moderno Streamable HTTP (Stateless con caché JWT por usuario)
    // Compatible nativamente con VS Code (Copilot), OpenAI Codex y Antigravity sin caídas de stream
    const handleStreamableHttpPost = async (req: Request, res: Response) => {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const { username, password, token } = extractCredentials(req);
      const sessionKey = token
        ? `http-token:${tokenSessionKey(token)}`
        : username
          ? `http-user:${username.toLowerCase()}`
          : `http-anon:${clientIp}`;
      const session = sessionManager.getOrCreateSession(sessionKey, username, password, token);

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const server = createMcpServer(session);

      res.on('close', () => {
        transport.close().catch(() => {});
        server.close().catch(() => {});
      });

      try {
        await runInSession(session, async () => {
          await server.connect(transport);
          await transport.handleRequest(req, res, req.body);
        });
      } catch (error: any) {
        logger.error(
          `Error en petición Streamable HTTP [Usuario: '${username || 'anónimo'}']:`,
          error
        );
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null,
          });
        }
      }
    };

    const handleSseOrMethodNotAllowed = (req: Request, res: Response) => {
      // Si el cliente ya negoció Streamable HTTP (envía mcp-protocol-version o mcp-session-id),
      // responder 405 indica según la especificación MCP que el servidor opera en modo Stateless sin stream GET adicional.
      if (req.headers['mcp-protocol-version'] || req.headers['mcp-session-id']) {
        res.status(405).set('Allow', 'POST, DELETE').end();
        return;
      }
      return handleSseConnection(req, res);
    };

    app.post('/mcp', handleStreamableHttpPost);
    app.post('/sse', handleStreamableHttpPost);
    app.delete('/mcp', (_req: Request, res: Response) => {
      res.status(204).end();
    });
    app.delete('/sse', (_req: Request, res: Response) => {
      res.status(204).end();
    });
    app.get('/sse', handleSseOrMethodNotAllowed);
    app.get('/mcp', handleSseOrMethodNotAllowed);

    // 3. Endpoint POST para recepción de mensajes JSON-RPC
    app.post('/messages', async (req: Request, res: Response) => {
      const sessionId = req.query.sessionId as string;
      if (!sessionId) {
        logger.warn('POST /messages recibido sin parámetro sessionId');
        res.status(400).send('Missing sessionId parameter');
        return;
      }

      const sessionEntry = transports.get(sessionId);
      if (!sessionEntry) {
        logger.warn(`POST /messages recibido para sesión inexistente o expirada: ${sessionId}`);
        res.status(404).send('Session not found or expired');
        return;
      }

      const { transport } = sessionEntry;
      const session = sessionManager.getSession(sessionId);

      // Actualizar credenciales si vienen provistas en este request POST específico
      const { username: postUser, password: postPass, token: postToken } = extractCredentials(req);
      if (session) {
        const credsChanged =
          (postUser && postUser !== session.username) ||
          (postToken && postToken !== session.token) ||
          (postPass && postPass !== session.password);

        if (credsChanged) {
          session.token = undefined;
          session.tokenExpiresAt = undefined;
          session.responsibleInfo = undefined;
          session.lastTokenWarningAt = undefined;
        }
        if (postUser) session.username = postUser;
        if (postToken) {
          session.token = postToken;
          session.password = undefined;
        } else if (postPass) {
          session.password = postPass;
        }
        session.lastActiveAt = Date.now();
      }

      try {
        if (session) {
          await runInSession(session, async () => {
            await transport.handlePostMessage(req, res, req.body);
          });
        } else {
          await transport.handlePostMessage(req, res, req.body);
        }
      } catch (error: any) {
        logger.error(`Error procesando mensaje POST en sesión ${sessionId}:`, error);
        if (!res.headersSent) {
          res.status(500).send('Error handling request');
        }
      }
    });

    httpServer = app.listen(env.PORT, env.HOST, () => {
      logger.info(`Servidor HTTP/SSE escuchando en http://${env.HOST}:${env.PORT}`);
      logger.info(`   -> Endpoint SSE: http://${env.HOST}:${env.PORT}/sse`);
      logger.info(`   -> Endpoint Health: http://${env.HOST}:${env.PORT}/health`);
    });

    httpServer.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE' && transportMode === 'both') {
        logger.warn(`Puerto ${env.PORT} ocupado. Continuando en modo Stdio.`);
      } else {
        logger.error(`Error en servidor HTTP en puerto ${env.PORT}:`, err);
        if (transportMode === 'sse') {
          process.exit(1);
        }
      }
    });
  }

  // Iniciar servidor Stdio si aplica
  if (transportMode === 'stdio' || transportMode === 'both') {
    const stdioServer = createMcpServer();
    const stdioTransport = new StdioServerTransport();
    await stdioServer.connect(stdioTransport);
    logger.info('Servidor MCP conectado y escuchando vía Stdio JSON-RPC 2.0.');
  }

  // Manejo de señales de terminación
  const shutdown = async () => {
    logger.info('Cerrando servidor MCP...');
    for (const [, entry] of transports.entries()) {
      try {
        await entry.transport.close();
        await entry.server.close();
      } catch {
        // Ignorar errores al cerrar transporte
      }
    }
    transports.clear();
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  logger.error('Error fatal al iniciar servidor MCP:', error);
  process.exit(1);
});
