import axios, { AxiosInstance } from 'axios';
import http from 'node:http';
import https from 'node:https';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { getCurrentSession } from './session-context.js';
import { authManager } from './auth-manager.js';

const isHttps = env.API_BASE_URL.startsWith('https');

export const apiClient: AxiosInstance = axios.create({
  baseURL: env.API_BASE_URL,
  timeout: env.API_TIMEOUT_MS,
  headers: {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
  },
  httpAgent: new http.Agent({ keepAlive: true }),
  httpsAgent: isHttps
    ? new https.Agent({
        rejectUnauthorized: env.API_REJECT_UNAUTHORIZED,
        keepAlive: true,
      })
    : undefined,
});

apiClient.interceptors.request.use(
  (config) => {
    if (config.headers && config.headers.Authorization === undefined) {
      const token = authManager.getCurrentToken();
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }

    const session = getCurrentSession();
    const userLabel = session
      ? session.username || 'token-session'
      : env.AUTH_USERNAME || 'token-session';
    logger.debug(
      `[HTTP REQ] ${config.method?.toUpperCase()} ${config.baseURL}${config.url} [User: ${userLabel}]`
    );
    return config;
  },
  (error) => {
    logger.error('[HTTP REQ ERROR]', error?.message || error);
    return Promise.reject(error);
  }
);

apiClient.interceptors.response.use(
  (response) => {
    logger.debug(
      `[HTTP RES] ${response.status} ${response.config.method?.toUpperCase()} ${response.config.url}`
    );
    return response;
  },
  async (error) => {
    const originalRequest = error.config as (typeof error.config & { _retry?: boolean }) | undefined;
    if (error.response) {
      logger.error(
        `[HTTP RES ERROR] ${error.response.status} ${originalRequest?.url}:`,
        JSON.stringify(error.response.data)
      );
      if (
        error.response.status === 401 &&
        originalRequest &&
        !originalRequest._retry &&
        !originalRequest.url?.includes('/Responsibles/authenticate')
      ) {
        originalRequest._retry = true;
        authManager.invalidateToken();
        try {
          const freshToken = await authManager.getValidToken();
          if (freshToken) {
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers.Authorization = `Bearer ${freshToken}`;
            return apiClient(originalRequest);
          }
        } catch {
          // Si falla la re-autenticación, propagar el error 401 original
        }
      } else if (error.response.status === 401) {
        authManager.invalidateToken();
      }
    } else if (error.request) {
      logger.error(
        `[HTTP NET ERROR] No hubo respuesta del servidor ${env.API_BASE_URL}:`,
        error.message
      );
    } else {
      logger.error('[HTTP ERROR]', error.message);
    }
    return Promise.reject(error);
  }
);
