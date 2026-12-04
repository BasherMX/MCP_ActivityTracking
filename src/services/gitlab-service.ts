import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export class GitLabService {
  /**
   * Crea un issue en GitLab a partir de un work item existente del proyecto.
   * SEGURIDAD EN PRODUCCIÓN: Soporta intercepción en modo dry-run.
   */
  public async createIssueFromWorkItem(
    projectId: number,
    workItemId: number,
    repositoryId: number,
    dryRun?: boolean
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const targetEndpoint = `/api/v1/projects/${projectId}/gitlab/work-items/${workItemId}/create-issue`;
    const payload = { repositoryId };

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de creación de issue en GitLab para work item ${workItemId} (proyecto ${projectId}, repositorio ${repositoryId}).`
      );
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST ${targetEndpoint}`,
        payloadPrepared: payload,
        message: `Validación de creación de issue en GitLab para el work item ${workItemId} en el repositorio ${repositoryId} exitosa. No se registraron cambios en producción (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    try {
      logger.info(`[PRODUCCIÓN REAL] Ejecutando POST ${targetEndpoint}...`);
      const response = await apiClient.post(targetEndpoint, payload);
      return response.data;
    } catch (error: any) {
      logger.error(
        `Error al crear issue en GitLab para work item ${workItemId} (proyecto ${projectId}):`,
        error?.response?.data || error?.message
      );
      throw error;
    }
  }
}

export const gitlabService = new GitLabService();
