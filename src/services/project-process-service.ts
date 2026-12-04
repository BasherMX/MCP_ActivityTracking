import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export class ProjectProcessService {
  /**
   * Lista los procesos configurados para un proyecto específico.
   */
  public async getProjectProcesses(projectId: number): Promise<any[]> {
    await authManager.getValidToken();
    try {
      logger.info(`Consultando procesos del proyecto ${projectId}...`);
      const response = await apiClient.get(`/api/v1/project-processes/by-project/${projectId}`);
      return response.data || [];
    } catch (error: any) {
      logger.error(`Error al consultar procesos del proyecto ${projectId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Obtiene el detalle de un proceso de proyecto y sus etapas resueltas.
   */
  public async getProjectProcessDetail(processId: number): Promise<any> {
    await authManager.getValidToken();
    const [detailRes, stagesRes] = await Promise.allSettled([
      apiClient.get(`/api/v1/project-processes/${processId}`),
      apiClient.get(`/api/v1/project-processes/${processId}/resolved-stages`),
    ]);

    if (detailRes.status === 'rejected') {
      throw detailRes.reason;
    }

    return {
      process: detailRes.value.data,
      resolvedStages: stagesRes.status === 'fulfilled' ? stagesRes.value.data || [] : [],
    };
  }

  public async createProjectProcess(
    data: { projectId: number; productId: number; name: string; description?: string; isActive?: boolean },
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const payload = {
      projectId: data.projectId,
      productId: data.productId,
      name: data.name,
      description: data.description,
      isActive: data.isActive ?? true,
    };

    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/project-processes',
        payloadPrepared: payload,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.post('/api/v1/project-processes', payload);
    return response.data;
  }

  public async updateProjectProcess(
    processId: number,
    data: { name?: string; description?: string; isActive?: boolean },
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `PUT /api/v1/project-processes/${processId}`,
        payloadPrepared: data,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.put(`/api/v1/project-processes/${processId}`, data);
    return response.data;
  }

  public async deleteProjectProcess(processId: number, dryRun?: boolean): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `DELETE /api/v1/project-processes/${processId}`,
        processId,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.delete(`/api/v1/project-processes/${processId}`);
    return response.data || { deleted: true, processId };
  }

  public async addStage(
    processId: number,
    data: { parentStageId?: number | null; name: string; description?: string; order?: number | null; isActive?: boolean },
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const payload = {
      parentStageId: data.parentStageId ?? null,
      name: data.name,
      description: data.description,
      order: data.order ?? null,
      isActive: data.isActive ?? true,
    };

    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/project-processes/${processId}/stages`,
        payloadPrepared: payload,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.post(`/api/v1/project-processes/${processId}/stages`, payload);
    return response.data;
  }

  public async updateStage(
    stageId: number,
    data: { name?: string; description?: string; order?: number | null; isActive?: boolean },
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `PUT /api/v1/project-processes/stages/${stageId}`,
        payloadPrepared: data,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.put(`/api/v1/project-processes/stages/${stageId}`, data);
    return response.data;
  }

  public async deleteStage(stageId: number, dryRun?: boolean): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `DELETE /api/v1/project-processes/stages/${stageId}`,
        stageId,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.delete(`/api/v1/project-processes/stages/${stageId}`);
    return response.data || { deleted: true, stageId };
  }
}

export const projectProcessService = new ProjectProcessService();
