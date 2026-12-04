import { apiClient } from './api-client.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { ResponsibleDto, AuthenticateDto } from '../types/openapi.js';
import { getCurrentSession } from './session-context.js';

interface CachedAuth {
  token: string;
  tokenExpiresAt: number;
  responsibleInfo: ResponsibleDto;
}

class AuthManager {
  // Caché global en memoria de tokens válidos indexados por username (minúsculas)
  private userAuthCache = new Map<string, CachedAuth>();

  // Promesas de autenticación activas para evitar peticiones duplicadas simultáneas por usuario
  private pendingAuth = new Map<string, Promise<string | null>>();

  // Caché de identidad por token para evitar consultas repetidas cuando se usa PAT o JWT sin login directo
  private tokenIdentityCache = new Map<string, ResponsibleDto>();
  private pendingIdentity = new Map<string, Promise<ResponsibleDto | null>>();

  // Fallback para ejecución standalone (Stdio / scripts)
  private defaultToken: string | null = null;
  private defaultTokenExpiresAt: number | null = null;
  private defaultResponsibleInfo: ResponsibleDto | null = null;
  private invalidatedTokens = new Set<string>();

  /**
   * Obtiene un token JWT válido para el contexto de usuario actual.
   * Si no existe o está por expirar, ejecuta login automático.
   */
  public async getValidToken(): Promise<string | null> {
    const session = getCurrentSession();
    const now = Date.now();
    const minLifeMs = 3 * 60 * 1000; // Al menos 3 minutos de vigencia

    // 1. Contexto de sesión multi-usuario activo
    if (session?.token) {
      if (!session.tokenExpiresAt || session.tokenExpiresAt - now > minLifeMs) {
        await this.ensureResponsibleIdentity(session.token);
        return session.token;
      }
    }

    if (session && session.username) {
      if (session.token && session.tokenExpiresAt && session.tokenExpiresAt - now > minLifeMs) {
        await this.ensureResponsibleIdentity(session.token);
        return session.token;
      }

      const targetUsername = session.username || env.AUTH_USERNAME;
      const targetKey = targetUsername.toLowerCase();

      // Verificar si tenemos un token en caché para este usuario
      const cached = this.userAuthCache.get(targetKey);
      if (cached && cached.tokenExpiresAt - now > minLifeMs) {
        session.token = cached.token;
        session.tokenExpiresAt = cached.tokenExpiresAt;
        session.responsibleInfo = cached.responsibleInfo;
        return session.token;
      }

      // Si no hay token en caché, autenticar con las credenciales de la sesión
      const password = session.password || (targetUsername === env.AUTH_USERNAME ? env.AUTH_PASSWORD : '');
      const token = await this.authenticate(targetUsername, password);
      if (token) {
        session.token = token;
        const fresh = this.userAuthCache.get(targetKey);
        if (fresh) {
          session.responsibleInfo = fresh.responsibleInfo;
          session.tokenExpiresAt = fresh.tokenExpiresAt;
        }
      }
      return token;
    }

    // 2. Modo fallback (Stdio / Scripts directos usando .env)
    const configuredToken = this.getConfiguredToken();
    if (configuredToken) {
      if (this.invalidatedTokens.has(configuredToken)) {
        return null;
      }
      this.defaultToken = configuredToken;
      this.defaultTokenExpiresAt = null;
      await this.ensureResponsibleIdentity(configuredToken);
      return configuredToken;
    }

    if (this.defaultToken && this.defaultTokenExpiresAt && this.defaultTokenExpiresAt - now > minLifeMs) {
      return this.defaultToken;
    }

    const defaultKey = env.AUTH_USERNAME.toLowerCase();
    const cachedDefault = this.userAuthCache.get(defaultKey);
    if (cachedDefault && cachedDefault.tokenExpiresAt - now > minLifeMs) {
      this.defaultToken = cachedDefault.token;
      this.defaultTokenExpiresAt = cachedDefault.tokenExpiresAt;
      this.defaultResponsibleInfo = cachedDefault.responsibleInfo;
      return this.defaultToken;
    }

    return await this.authenticate(env.AUTH_USERNAME, env.AUTH_PASSWORD);
  }

  /**
   * Resuelve dinámicamente la identidad (ResponsibleDto) cuando la sesión usa un token PAT o JWT
   * sin haber pasado por /Responsibles/authenticate, evitando IDs nulos o usuarios fijos.
   */
  public async ensureResponsibleIdentity(token: string): Promise<ResponsibleDto | null> {
    if (!token) return null;

    const existing = this.getCachedResponsible();
    if (existing && existing.id > 0) {
      return existing;
    }

    const session = getCurrentSession();
    const cachedByToken = this.tokenIdentityCache.get(token);
    if (cachedByToken) {
      if (session) session.responsibleInfo = cachedByToken;
      else this.defaultResponsibleInfo = cachedByToken;
      return cachedByToken;
    }

    const pending = this.pendingIdentity.get(token);
    if (pending) return pending;

    const resolvePromise = (async () => {
      try {
        let jwtId: number | undefined;
        let jwtUsername: string | undefined;

        // Intentar extraer claims si el token es un JWT
        const parts = token.split('.');
        if (parts.length === 3) {
          try {
            const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
            const rawId = payload.nameid || payload.sub || payload.responsibleId;
            if (rawId && /^\d+$/.test(String(rawId))) {
              jwtId = Number(rawId);
            }
            const rawUser = payload.unique_name || payload.username || payload.preferred_username;
            if (typeof rawUser === 'string' && rawUser.trim()) {
              jwtUsername = rawUser.trim();
            }
          } catch {
            // No es JWT decodificable
          }
        }

        const targetUsername = (
          session?.username ||
          jwtUsername ||
          (!session ? env.AUTH_USERNAME : '')
        )
          .trim()
          .toLowerCase();

        if (!jwtId && !targetUsername) {
          return null;
        }

        const response = await apiClient.get<ResponsibleDto[]>('/api/v1/Responsibles/active', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const list = response.data || [];
        const matched = list.find(
          (r) =>
            (jwtId !== undefined && r.id === jwtId) ||
            (targetUsername !== '' && r.username?.toLowerCase() === targetUsername),
        );

        if (matched) {
          this.tokenIdentityCache.set(token, matched);
          if (session) {
            session.responsibleInfo = matched;
          } else {
            this.defaultResponsibleInfo = matched;
          }
          logger.info(`Identidad de sesión resuelta dinámicamente: ${matched.fullName} (ID ${matched.id}).`);
          return matched;
        }
      } catch (err: any) {
        logger.warn(`No se pudo resolver identidad dinámica desde token: ${err?.message || err}`);
      } finally {
        this.pendingIdentity.delete(token);
      }
      return null;
    })();

    this.pendingIdentity.set(token, resolvePromise);
    return resolvePromise;
  }

  /**
   * Obtiene el token personal configurado sin exponerlo en logs ni persistirlo.
   */
  private getConfiguredToken(): string {
    return (env.ACTIVITY_TRACKING_TOKEN || env.MCP_TOKEN_TEMPORAL).trim();
  }

  /**
   * Ejecuta autenticación contra /api/v1/Responsibles/authenticate
   */
  public async authenticate(customUsername?: string, customPassword?: string): Promise<string | null> {
    const session = getCurrentSession();
    const username = (customUsername || session?.username || env.AUTH_USERNAME).trim();
    const password = customPassword !== undefined ? customPassword : (session?.password || env.AUTH_PASSWORD);

    if (!username) {
      logger.error('No se ha proporcionado nombre de usuario para autenticación.');
      return null;
    }

    const authKey = username.toLowerCase();

    // Evitar peticiones concurrentes duplicadas para el mismo usuario
    const pending = this.pendingAuth.get(authKey);
    if (pending) {
      return pending;
    }

    const authPromise = (async () => {
      try {
        logger.info(`Autenticando usuario '${username}' en ${env.API_BASE_URL}...`);
        const body: AuthenticateDto = {
          username,
          password,
        };

        const response = await apiClient.post<ResponsibleDto>('/api/v1/Responsibles/authenticate', body, {
          headers: {
            Authorization: '',
          },
        });

        if (response.data && response.data.token) {
          const token = response.data.token;
          let expiresAt = Date.now() + 8 * 60 * 60 * 1000;

          try {
            const parts = token.split('.');
            if (parts.length === 3) {
              const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
              if (payload.exp) {
                expiresAt = payload.exp * 1000;
              }
            }
          } catch {
            // Ignorar fallo de decodificación y usar expiración estimada
          }

          const authData: CachedAuth = {
            token,
            tokenExpiresAt: expiresAt,
            responsibleInfo: response.data,
          };

          this.userAuthCache.set(authKey, authData);

          if (session && session.username.toLowerCase() === authKey) {
            session.token = token;
            session.tokenExpiresAt = expiresAt;
            session.responsibleInfo = response.data;
          }

          if (username.toLowerCase() === env.AUTH_USERNAME.toLowerCase()) {
            this.defaultToken = token;
            this.defaultTokenExpiresAt = expiresAt;
            this.defaultResponsibleInfo = response.data;
          }

          logger.info(`Autenticación exitosa para '${response.data.fullName || username}'. Token JWT aislado en memoria.`);
          return token;
        }

        logger.warn(`La respuesta de autenticación para '${username}' no incluyó token JWT.`);
        return null;
      } catch (error: any) {
        logger.error(`Error al autenticar usuario '${username}' contra la API:`, error?.response?.data || error?.message || error);
        return null;
      } finally {
        this.pendingAuth.delete(authKey);
      }
    })();

    this.pendingAuth.set(authKey, authPromise);
    return authPromise;
  }

  /**
   * Invalida el token en memoria tras error 401
   */
  public invalidateToken(): void {
    const session = getCurrentSession();
    if (session) {
      logger.warn(`Invalidando token en memoria para sesión ${session.sessionId} (usuario '${session.username}') tras error 401.`);
      if (session.username) {
        this.userAuthCache.delete(session.username.toLowerCase());
      }
      if (session.token) {
        this.invalidatedTokens.add(session.token);
        this.tokenIdentityCache.delete(session.token);
      }
      session.token = undefined;
      session.tokenExpiresAt = undefined;
      session.responsibleInfo = undefined;
    } else {
      logger.warn('Invalidando token por defecto en memoria tras error 401.');
      const configuredToken = this.getConfiguredToken();
      if (configuredToken) {
        this.invalidatedTokens.add(configuredToken);
        this.tokenIdentityCache.delete(configuredToken);
      }
      this.userAuthCache.delete(env.AUTH_USERNAME.toLowerCase());
      this.defaultToken = null;
      this.defaultTokenExpiresAt = null;
      this.defaultResponsibleInfo = null;
    }
  }

  /**
   * Retorna el token actual para el contexto en ejecución (usado por el interceptor HTTP).
   */
  public getCurrentToken(): string | null {
    const session = getCurrentSession();
    if (session?.token) {
      if (this.invalidatedTokens.has(session.token)) {
        return null;
      }
      return session.token;
    }
    if (session?.username) {
      const cached = this.userAuthCache.get(session.username.toLowerCase());
      if (cached && cached.tokenExpiresAt > Date.now()) {
        return cached.token;
      }
    }
    if (this.defaultToken && !this.invalidatedTokens.has(this.defaultToken)) {
      return this.defaultToken;
    }
    const configuredToken = this.getConfiguredToken();
    return configuredToken && !this.invalidatedTokens.has(configuredToken) ? configuredToken : null;
  }

  /**
   * Retorna la información de responsable en caché para el contexto activo.
   */
  public getCachedResponsible(): ResponsibleDto | null {
    const session = getCurrentSession();
    if (session?.responsibleInfo) {
      return session.responsibleInfo;
    }
    if (session?.username) {
      const cached = this.userAuthCache.get(session.username.toLowerCase());
      if (cached?.responsibleInfo) {
        return cached.responsibleInfo;
      }
    }
    if (session) {
      return null;
    }
    return this.defaultResponsibleInfo;
  }

  /**
   * Obtiene dinámicamente el ID del responsable del usuario en contexto.
   */
  public getResponsibleId(): number {
    const info = this.getCachedResponsible();
    if (info && typeof info.id === 'number' && info.id > 0) {
      return info.id;
    }
    if (getCurrentSession()) {
      return 0;
    }
    return env.DEFAULT_RESPONSIBLE_ID || 0;
  }

  /**
   * Obtiene dinámicamente el nombre completo del responsable en contexto.
   */
  public getResponsibleName(): string {
    const info = this.getCachedResponsible();
    if (info && info.fullName) {
      return info.fullName;
    }
    const session = getCurrentSession();
    if (session && session.username) {
      return session.username;
    }
    return env.DEFAULT_RESPONSIBLE_NAME || env.AUTH_USERNAME;
  }

  /**
   * Obtiene dinámicamente el ID del servicio asignado al usuario en contexto.
   */
  public getDefaultServiceId(): number {
    const info = this.getCachedResponsible();
    if (info && info.services && info.services.length > 0) {
      const primaryService = info.services[0];
      const sId = (primaryService as any)?.id || primaryService?.serviceId;
      if (typeof sId === 'number' && sId > 0) {
        return sId;
      }
    }
    return env.DEFAULT_SERVICE_ID || 4;
  }
}

export const authManager = new AuthManager();
