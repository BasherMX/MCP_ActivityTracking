import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export class DeliverableService {
  /**
   * Consulta la lista de entregables desde la API, con filtro opcional por productId en memoria.
   */
  public async getDeliverables(productId?: number): Promise<any[]> {
    await authManager.getValidToken();

    try {
      logger.info('Consultando entregables desde /api/v1/Deliverables...');
      const response = await apiClient.get<any[]>('/api/v1/Deliverables');
      let deliverables = response.data || [];

      if (productId !== undefined) {
        deliverables = deliverables.filter((d) => d.productId === productId);
      }

      logger.info(`Se obtuvieron ${deliverables.length} entregables.`);
      return deliverables;
    } catch (error: any) {
      logger.error('Error al consultar entregables:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Crea un nuevo entregable asociado a un producto.
   * Soporta modo Dry-Run para validación sin escritura en producción.
   */
  public async createDeliverable(
    data: { name: string; requiresReview?: boolean; productId: number },
    dryRun = false
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const payload = {
      name: data.name,
      requiresReview: data.requiresReview ?? false,
      productId: data.productId,
    };

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de creación de entregable '${payload.name}'.`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/Deliverables',
        payloadPrepared: payload,
        message: `Validación de entregable '${payload.name}' exitosa. No se registraron cambios en producción (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();

    try {
      logger.info(`[PRODUCCIÓN REAL] Ejecutando POST /api/v1/Deliverables para '${payload.name}'...`);
      const response = await apiClient.post('/api/v1/Deliverables', payload);
      return response.data;
    } catch (error: any) {
      logger.error('Error al crear entregable:', error?.response?.data || error?.message);
      throw error;
    }
  }
}

export const deliverableService = new DeliverableService();
