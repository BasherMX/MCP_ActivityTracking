import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { catalogService } from './catalog-service.js';
import { WorkItemDto, SprintSyncResultDto, WorkItemSyncResultDto } from '../types/openapi.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export class SprintService {
  /**
   * Consulta los work items asociados a un sprint en tiempo real.
   * Si no se especifica sprintId, resuelve DINÁMICAMENTE el último sprint activo del proyecto.
   * Operación 100% de LECTURA segura.
   */
  public async getSprintWorkItems(
    sprintId?: number,
    projectId = env.DEFAULT_PROJECT_ID,
    assignedToFilter?: string
  ): Promise<{ sprintInfo: any; workItems: WorkItemDto[] }> {
    await authManager.getValidToken();

    let targetSprintId = sprintId;
    let sprintInfo: any = null;

    if (!targetSprintId || targetSprintId === 0) {
      sprintInfo = await catalogService.getLatestSprintForProject(projectId);
      if (sprintInfo) {
        targetSprintId = sprintInfo.id;
      }
    }

    if (!targetSprintId) {
      logger.warn(`No se encontró un sprint para el proyecto ${projectId}.`);
      return { sprintInfo: null, workItems: [] };
    }

    try {
      logger.info(`Consultando work items del Sprint ${targetSprintId} dinámicamente...`);
      const response = await apiClient.get<WorkItemDto[]>(`/api/v1/Sprints/${targetSprintId}/work-items`);
      let items = response.data || [];

      if (assignedToFilter && assignedToFilter.trim()) {
        const query = assignedToFilter.toLowerCase().trim();
        items = items.filter((item) => item.assignedTo?.toLowerCase().includes(query));
      }

      logger.info(`Se obtuvieron ${items.length} work items del Sprint ${targetSprintId}.`);
      return {
        sprintInfo: sprintInfo || { id: targetSprintId },
        workItems: items,
      };
    } catch (error: any) {
      logger.error(`Error al consultar work items del Sprint ${targetSprintId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Sincroniza dinámicamente los Sprints y Work Items de un proyecto con Azure DevOps / GitLab.
   */
  public async syncSprintsByProject(projectId = env.DEFAULT_PROJECT_ID, dryRun?: boolean): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/Sprints/sync/${projectId}`,
        projectId,
        message: `Simulación exitosa: sincronización de sprints para proyecto ${projectId}.`,
      };
    }

    await authManager.getValidToken();

    try {
      logger.info(`Sincronizando sprints para el proyecto ${projectId} dinámicamente (timeout 60s)...`);
      const response = await apiClient.post<SprintSyncResultDto>(
        `/api/v1/Sprints/sync/${projectId}`,
        {},
        { timeout: 60000 },
      );
      logger.info(`Sincronización de sprints completada:`, JSON.stringify(response.data));
      return response.data;
    } catch (error: any) {
      logger.error(`Error al sincronizar sprints del proyecto ${projectId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Repara las fechas de sincronización de sprints de un proyecto (POST /api/v1/Sprints/fix-sync-dates/{projectId}).
   */
  public async fixSprintSyncDates(projectId = env.DEFAULT_PROJECT_ID, dryRun?: boolean): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/Sprints/fix-sync-dates/${projectId}`,
        projectId,
        message: `Simulación exitosa: reparación de fechas de sincronización para proyecto ${projectId}.`,
      };
    }

    await authManager.getValidToken();

    try {
      logger.info(`Reparando fechas de sincronización de sprints para proyecto ${projectId}...`);
      const response = await apiClient.post(
        `/api/v1/Sprints/fix-sync-dates/${projectId}`,
        {},
        { timeout: 60000 },
      );
      return response.data;
    } catch (error: any) {
      logger.error(`Error al reparar fechas de sincronización del proyecto ${projectId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Sincroniza dinámicamente los Work Items de un Sprint específico desde Azure DevOps.
   */
  public async syncWorkItemsBySprint(sprintId: number, dryRun?: boolean): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/Sprints/${sprintId}/work-items/sync`,
        sprintId,
        message: `Simulación exitosa: sincronización de work items para sprint ${sprintId}.`,
      };
    }

    await authManager.getValidToken();

    try {
      logger.info(`Sincronizando work items del Sprint ${sprintId} (timeout 60s)...`);
      const response = await apiClient.post<WorkItemSyncResultDto>(
        `/api/v1/Sprints/${sprintId}/work-items/sync`,
        {},
        { timeout: 60000 },
      );
      logger.info(`Sincronización de work items completada:`, JSON.stringify(response.data));
      return response.data;
    } catch (error: any) {
      logger.error(`Error al sincronizar work items del sprint ${sprintId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Ejecuta la sincronización completa y dinámica del sprint activo/reciente de un proyecto.
   */
  public async syncLatestSprintForProject(
    projectId = env.DEFAULT_PROJECT_ID,
    explicitSprintId?: number,
    fixSyncDates = false,
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    let fixDatesResult: any = null;
    if (fixSyncDates) {
      fixDatesResult = await this.fixSprintSyncDates(projectId, isDryRun);
    }

    // 1. Sincronizar Sprints del proyecto
    const resSprints = await this.syncSprintsByProject(projectId, isDryRun);

    // 2. Resolver el sprint activo/reciente a sincronizar
    let targetSprintId = explicitSprintId;
    let selectedSprint: any = null;
    if (!targetSprintId) {
      selectedSprint = await catalogService.getLatestSprintForProject(projectId);
      if (selectedSprint) {
        targetSprintId = selectedSprint.id;
      }
    } else {
      const allSprints = await catalogService.getSprints(projectId);
      selectedSprint = allSprints.find((s) => s.id === targetSprintId) || { id: targetSprintId };
    }

    let resWorkItems: WorkItemSyncResultDto | null = null;
    if (targetSprintId) {
      resWorkItems = await this.syncWorkItemsBySprint(targetSprintId, isDryRun);
    }

    return {
      projectId,
      sprintId: targetSprintId,
      selectedSprint: selectedSprint
        ? {
            id: selectedSprint.id,
            name: selectedSprint.name,
            status: selectedSprint.status,
            startDate: selectedSprint.startDate,
            endDate: selectedSprint.endDate,
          }
        : null,
      ...(fixDatesResult ? { fixSyncDates: fixDatesResult } : {}),
      sprintsSync: resSprints,
      workItemsSync: resWorkItems,
      message: `Sincronización dinámica completada exitosamente para sprint ${selectedSprint?.name || targetSprintId || 'N/A'}.`,
    };
  }
}

export const sprintService = new SprintService();
