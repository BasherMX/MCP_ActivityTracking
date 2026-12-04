import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { catalogService } from './catalog-service.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export class ServiceCatalogAdminService {
  // ============================================================================
  // SERVICIOS (/api/v1/Services)
  // ============================================================================

  public async createService(
    data: { name: string; description?: string },
    dryRun = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const payload = { name: data.name, description: data.description };

    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/Services',
        payloadPrepared: payload,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Creando servicio '${data.name}'...`);
    const response = await apiClient.post('/api/v1/Services', payload);
    catalogService.invalidateCache();
    return response.data;
  }

  public async updateService(
    id: number,
    data: { name?: string; description?: string },
    dryRun = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `PUT /api/v1/Services/${id}`,
        payloadPrepared: data,
      };
    }

    await authManager.getValidToken();
    const existing = await apiClient.get(`/api/v1/Services/${id}`).then((r) => r.data).catch(() => ({}));
    const payload = {
      name: data.name ?? existing.name,
      description: data.description ?? existing.description,
    };
    const response = await apiClient.put(`/api/v1/Services/${id}`, payload);
    catalogService.invalidateCache();
    return response.data;
  }

  public async deleteService(id: number, dryRun = false): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `DELETE /api/v1/Services/${id}`,
        id,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.delete(`/api/v1/Services/${id}`);
    catalogService.invalidateCache();
    return response.data || { deleted: true, id };
  }

  // ============================================================================
  // PRODUCTOS (/api/v1/Products)
  // ============================================================================

  public async getProductById(id: number): Promise<any> {
    await authManager.getValidToken();
    const response = await apiClient.get(`/api/v1/Products/${id}`);
    return response.data;
  }

  public async createProduct(
    data: {
      name: string;
      serviceId: number;
      description?: string;
      processFlowMarkdown?: string;
      isProposal?: boolean;
    },
    dryRun = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const payload = {
      name: data.name,
      isProposal: data.isProposal ?? false,
      description: data.description,
      processFlowMarkdown: data.processFlowMarkdown,
      serviceId: data.serviceId,
    };

    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/Products',
        payloadPrepared: {
          ...payload,
          processFlowMarkdownLength: payload.processFlowMarkdown?.length ?? 0,
        },
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Creando producto '${data.name}' en servicio ${data.serviceId}...`);
    const response = await apiClient.post('/api/v1/Products', payload);
    catalogService.invalidateCache();
    return response.data;
  }

  public async updateProduct(
    id: number,
    data: {
      name?: string;
      serviceId?: number;
      description?: string;
      processFlowMarkdown?: string;
      isProposal?: boolean;
    },
    dryRun = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `PUT /api/v1/Products/${id}`,
        payloadPrepared: {
          ...data,
          processFlowMarkdownLength: data.processFlowMarkdown?.length,
        },
      };
    }

    await authManager.getValidToken();
    const existing = await this.getProductById(id).catch(() => ({}));
    const payload = {
      name: data.name ?? existing.name,
      isProposal: data.isProposal ?? existing.isProposal ?? false,
      description: data.description ?? existing.description,
      processFlowMarkdown: data.processFlowMarkdown ?? existing.processFlowMarkdown,
      serviceId: data.serviceId ?? existing.serviceId,
    };
    const response = await apiClient.put(`/api/v1/Products/${id}`, payload);
    catalogService.invalidateCache();
    return response.data;
  }

  public async deleteProduct(id: number, dryRun = false): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `DELETE /api/v1/Products/${id}`,
        id,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.delete(`/api/v1/Products/${id}`);
    catalogService.invalidateCache();
    return response.data || { deleted: true, id };
  }

  // ============================================================================
  // ETAPAS DE PROCESO (/api/v1/process-stages)
  // ============================================================================

  public async createProcessStage(
    data: {
      productId: number;
      name: string;
      description?: string;
      order: number;
      isActive?: boolean;
      isRepeatable?: boolean;
    },
    dryRun = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const payload = {
      productId: data.productId,
      name: data.name,
      description: data.description,
      order: data.order,
      isActive: data.isActive ?? true,
      isRepeatable: data.isRepeatable ?? false,
    };

    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/process-stages',
        payloadPrepared: payload,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.post('/api/v1/process-stages', payload);
    return response.data;
  }

  public async updateProcessStage(
    id: number,
    data: {
      name?: string;
      description?: string;
      order?: number;
      isActive?: boolean;
      isRepeatable?: boolean;
    },
    dryRun = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `PUT /api/v1/process-stages/${id}`,
        payloadPrepared: data,
      };
    }

    await authManager.getValidToken();
    const existing = await apiClient.get(`/api/v1/process-stages/${id}`).then((r) => r.data).catch(() => ({}));
    const payload = {
      name: data.name ?? existing.name,
      description: data.description ?? existing.description,
      order: data.order ?? existing.order,
      isActive: data.isActive ?? existing.isActive ?? true,
      isRepeatable: data.isRepeatable ?? existing.isRepeatable ?? false,
    };
    const response = await apiClient.put(`/api/v1/process-stages/${id}`, payload);
    return response.data;
  }

  public async deleteProcessStage(id: number, dryRun = false): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    if (isDryRun) {
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `DELETE /api/v1/process-stages/${id}`,
        id,
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.delete(`/api/v1/process-stages/${id}`);
    return response.data || { deleted: true, id };
  }
}

export const serviceCatalogAdminService = new ServiceCatalogAdminService();
