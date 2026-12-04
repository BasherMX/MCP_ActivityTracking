import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { catalogService } from './catalog-service.js';

export class SspticService {
  /**
   * Lista los servicios disponibles en SSPTIC y los catálogos vinculables locales.
   */
  public async getSspticServicesAndLinkables(): Promise<{
    sspticServices: any[];
    linkableServices: any[];
    linkableProducts: any[];
  }> {
    await authManager.getValidToken();
    try {
      logger.info('Consultando servicios SSPTIC y catálogos vinculables...');
      const [sspticRes, linkServRes, linkProdRes] = await Promise.allSettled([
        apiClient.get('/api/v1/ssptic/servicios'),
        apiClient.get('/api/v1/ssptic/vinculables/servicios'),
        apiClient.get('/api/v1/ssptic/vinculables/productos'),
      ]);

      return {
        sspticServices: sspticRes.status === 'fulfilled' ? sspticRes.value.data || [] : [],
        linkableServices: linkServRes.status === 'fulfilled' ? linkServRes.value.data || [] : [],
        linkableProducts: linkProdRes.status === 'fulfilled' ? linkProdRes.value.data || [] : [],
      };
    } catch (error: any) {
      logger.error('Error al consultar SSPTIC:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Obtiene la vista previa de un servicio en SSPTIC y sus productos antes de vincular/sincronizar.
   */
  public async previewSspticService(idServicio: number): Promise<any> {
    await authManager.getValidToken();
    try {
      logger.info(`Consultando preview de servicio SSPTIC ${idServicio}...`);
      const response = await apiClient.get(`/api/v1/ssptic/servicios/${idServicio}/preview`);
      return response.data;
    } catch (error: any) {
      logger.error(`Error al consultar preview SSPTIC ${idServicio}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Vincula un servicio local con un servicio de SSPTIC.
   */
  public async linkService(
    idServicio: number,
    localServiceId: number,
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/ssptic/servicios/${idServicio}/vincular`,
        payloadPrepared: { localServiceId },
        message: `Simulación exitosa: Servicio local ${localServiceId} listo para vincular con servicio SSPTIC ${idServicio}.`,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Vinculando servicio SSPTIC ${idServicio} con localServiceId ${localServiceId}...`);
    const response = await apiClient.post(`/api/v1/ssptic/servicios/${idServicio}/vincular`, {
      localServiceId,
    });
    catalogService.invalidateCache();
    return response.data;
  }

  /**
   * Vincula un producto local con un producto/clave de servicio en SSPTIC.
   */
  public async linkProduct(
    idServicio: number,
    localProductId: number,
    claveProductoServicio: string,
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/ssptic/servicios/${idServicio}/productos/vincular`,
        payloadPrepared: { localProductId, claveProductoServicio },
        message: `Simulación exitosa: Producto local ${localProductId} listo para vincular con clave '${claveProductoServicio}' en servicio SSPTIC ${idServicio}.`,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Vinculando producto ${localProductId} (${claveProductoServicio}) en servicio SSPTIC ${idServicio}...`);
    const response = await apiClient.post(`/api/v1/ssptic/servicios/${idServicio}/productos/vincular`, {
      localProductId,
      claveProductoServicio,
    });
    catalogService.invalidateCache();
    return response.data;
  }

  /**
   * Sincroniza un servicio y sus productos desde SSPTIC hacia la base local.
   */
  public async syncService(idServicio: number, dryRun?: boolean): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/ssptic/servicios/${idServicio}/sync`,
        idServicio,
        message: `Simulación exitosa: Sincronización de servicio SSPTIC ${idServicio} preparada.`,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Sincronizando servicio SSPTIC ${idServicio} (timeout 60s)...`);
    const response = await apiClient.post(
      `/api/v1/ssptic/servicios/${idServicio}/sync`,
      {},
      { timeout: 60000 },
    );
    catalogService.invalidateCache();
    return response.data;
  }
}

export const sspticService = new SspticService();
