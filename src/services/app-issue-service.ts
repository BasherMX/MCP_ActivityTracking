import FormData from 'form-data';
import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import {
  AppIssueDto,
  CreateAppIssueDto,
  UpdateAppIssueStatusDto,
  AppIssueFilterParams,
} from '../types/app-issue.types.js';

function normalizeAppIssueType(type?: string | null): string | undefined {
  if (!type) return undefined;
  const trimmed = type.trim();
  if (/^issue$/i.test(trimmed)) return 'Bug';
  if (/^bug$/i.test(trimmed)) return 'Bug';
  if (/^idea$/i.test(trimmed)) return 'Idea';
  return trimmed;
}

export class AppIssueService {
  /**
   * Consulta la lista de fallas técnicas (Bug) o propuestas de mejora (Idea) de la aplicación.
   */
  public async getAppIssues(params?: AppIssueFilterParams): Promise<AppIssueDto[]> {
    await authManager.getValidToken();

    try {
      logger.info('Consultando lista de AppIssues en la API...');
      const queryParams: Record<string, any> = {};
      if (params?.status) queryParams.status = params.status;
      if (params?.severity) queryParams.severity = params.severity;
      if (params?.reportedById) queryParams.reportedById = params.reportedById;
      const normalizedType = normalizeAppIssueType(params?.type);
      if (normalizedType && normalizedType !== 'All') queryParams.type = normalizedType;

      const response = await apiClient.get<AppIssueDto[]>('/api/v1/AppIssues', {
        params: queryParams,
      });
      return response.data || [];
    } catch (error: any) {
      logger.error('Error al consultar AppIssues:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Consulta el detalle de un AppIssue o Idea por su ID.
   */
  public async getAppIssueById(id: number): Promise<AppIssueDto> {
    await authManager.getValidToken();

    try {
      logger.info(`Consultando detalle de AppIssue ${id}...`);
      const response = await apiClient.get<AppIssueDto>(`/api/v1/AppIssues/${id}`);
      return response.data;
    } catch (error: any) {
      logger.error(`Error al consultar AppIssue ${id}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Reporta un nuevo error/bug ('Bug') o una propuesta de mejora ('Idea') en el sistema.
   * Normaliza automáticamente el alias legado 'Issue' a 'Bug' para cumplir con la API.
   */
  public async reportAppIssue(
    data: CreateAppIssueDto,
    dryRun?: boolean,
  ): Promise<any> {
    await authManager.getValidToken();
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const currentResponsibleId = authManager.getResponsibleId();
    const currentResponsibleName = authManager.getResponsibleName();
    const effectiveType = normalizeAppIssueType(data.type) || 'Bug';
    const effectiveSeverity = data.severity || (effectiveType === 'Idea' ? 'Low' : 'Medium');

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de reporte de ${effectiveType}: '${data.title}'.`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: 'POST /api/v1/AppIssues',
        reportedIssue: {
          title: data.title,
          description: data.description,
          type: effectiveType,
          severity: effectiveSeverity,
          pageUrl: data.pageUrl,
          hasAttachment: !!(data.fileBuffer && data.fileName),
          attachmentFileName: data.fileName || null,
          reportedById: currentResponsibleId,
          reportedByName: currentResponsibleName,
          status: 'Open',
        },
        message: `Simulación exitosa: ${effectiveType} '${data.title}' validado con severidad '${effectiveSeverity}'. Base de datos intacta (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Creando nuevo ${effectiveType}: '${data.title}'...`);

    const formData = new FormData();
    formData.append('Title', data.title);
    formData.append('Description', data.description);
    formData.append('Type', effectiveType);
    formData.append('Severity', effectiveSeverity);
    if (data.pageUrl) formData.append('PageUrl', data.pageUrl);
    if (data.userAgent) formData.append('UserAgent', data.userAgent);

    if (data.fileBuffer && data.fileName) {
      const contentType = data.contentType || data.mimeType || 'application/octet-stream';
      formData.append('File', data.fileBuffer, {
        filename: data.fileName,
        contentType,
      });
    }

    const response = await apiClient.post<AppIssueDto>('/api/v1/AppIssues', formData, {
      headers: {
        ...formData.getHeaders(),
      },
    });

    return response.data;
  }

  /**
   * Actualiza el estado y notas de resolución de un AppIssue o Idea.
   */
  public async updateAppIssueStatus(
    id: number,
    data: UpdateAppIssueStatusDto,
    dryRun?: boolean,
  ): Promise<any> {
    await authManager.getValidToken();
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de cambio de estado a '${data.status}' para AppIssue ${id}.`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `PUT /api/v1/AppIssues/${id}/status`,
        issueId: id,
        newStatus: data.status,
        resolutionNotes: data.resolutionNotes,
        message: `Simulación exitosa: Estado de issue ${id} actualizado a '${data.status}'. Base de datos intacta.`,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Actualizando estado de AppIssue ${id} a '${data.status}'...`);

    const response = await apiClient.put<AppIssueDto>(`/api/v1/AppIssues/${id}/status`, data);
    return response.data;
  }
}

export const appIssueService = new AppIssueService();
