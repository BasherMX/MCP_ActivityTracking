import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export interface AddWorkItemObservationInput {
  workItemId: number;
  type?: string;
  content: string;
  severity?: string;
  isDelay?: boolean;
  delayDays?: number;
  isRework?: boolean;
  collaboratorId?: number;
  createdBy?: string;
}

export class WorkItemObservationService {
  private buildPayload(data: AddWorkItemObservationInput) {
    return {
      workItemId: data.workItemId,
      type: data.type || 'Observation',
      content: data.content,
      severity: data.severity || 'Low',
      isDelay: data.isDelay ?? false,
      delayDays: data.delayDays ?? 0,
      isRework: data.isRework ?? false,
      collaboratorId: data.collaboratorId,
      createdBy: data.createdBy || authManager.getResponsibleName(),
    };
  }

  /**
   * Consulta las observaciones y el resumen de un work item en paralelo (100% LECTURA).
   */
  public async getWorkItemObservations(workItemId: number): Promise<{
    workItemId: number;
    observations: any[];
    summary: any | null;
  }> {
    await authManager.getValidToken();

    try {
      logger.info(`Consultando observaciones y resumen del work item ${workItemId}...`);

      const [observationsResponse, summaryResponse] = await Promise.all([
        apiClient.get(`/api/v1/WorkItemObservations/workitem/${workItemId}`),
        apiClient
          .get(`/api/v1/WorkItemObservations/workitem/${workItemId}/summary`)
          .catch((error: any) => {
            if (error?.response?.status === 404) {
              logger.debug(
                `No se encontró resumen de observaciones (404) para el work item ${workItemId}.`
              );
              return null;
            }
            throw error;
          }),
      ]);

      return {
        workItemId,
        observations: observationsResponse.data ?? [],
        summary: summaryResponse ? (summaryResponse.data ?? null) : null,
      };
    } catch (error: any) {
      logger.error(
        `Error al consultar observaciones del work item ${workItemId}:`,
        error?.response?.data || error?.message
      );
      throw error;
    }
  }

  /**
   * Registra una nueva observación en un work item.
   */
  public async addWorkItemObservation(
    data: AddWorkItemObservationInput,
    dryRun?: boolean
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (isDryRun) {
      const payloadPrepared = this.buildPayload(data);
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de alta de observación en work item ${data.workItemId}.`
      );
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/WorkItemObservations',
        payloadPrepared,
        message: `Simulación exitosa: Observación para el work item ${data.workItemId} validada. No se registraron cambios en producción (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    const payload = this.buildPayload(data);

    try {
      logger.info(
        `[PRODUCCIÓN REAL] Ejecutando POST /api/v1/WorkItemObservations para work item ${data.workItemId}...`
      );
      const response = await apiClient.post('/api/v1/WorkItemObservations', payload);
      return response.data;
    } catch (error: any) {
      logger.error(
        `Error al registrar observación en work item ${data.workItemId}:`,
        error?.response?.data || error?.message
      );
      throw error;
    }
  }
}

export const workItemObservationService = new WorkItemObservationService();
