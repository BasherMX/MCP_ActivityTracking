import fs from 'node:fs';
import path from 'node:path';
import mime from 'mime-types';
import FormData from 'form-data';
import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { activityService } from './activity-service.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { ActivityEvidenceDto } from '../types/openapi.js';

export interface UploadEvidenceOptions {
  filePath?: string;
  fileName?: string;
  content?: string;
  fileContent?: string;
  fileContentBase64?: string;
  description?: string;
  mimeType?: string;
}

export class EvidenceService {
  /**
   * Lista las evidencias (archivos y URLs) asociadas a una actividad (100% LECTURA).
   */
  public async listActivityEvidence(activityIdentifier: number | string): Promise<{
    activityId: number;
    count: number;
    evidences: ActivityEvidenceDto[];
  }> {
    await authManager.getValidToken();
    const activityId = await activityService.resolveNumericActivityId(activityIdentifier);

    try {
      logger.info(`Listando evidencias de la actividad ${activityId}...`);
      const response = await apiClient.get<ActivityEvidenceDto[]>(`/api/v1/activities/${activityId}/evidence`);
      const evidences = response.data || [];
      return {
        activityId,
        count: evidences.length,
        evidences,
      };
    } catch (error: any) {
      logger.error(`Error al listar evidencias de actividad ${activityId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Elimina una evidencia específica de una actividad.
   */
  public async deleteActivityEvidence(
    activityIdentifier: number | string,
    evidenceId: number,
    dryRun?: boolean
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const activityId = await activityService.resolveNumericActivityId(activityIdentifier);

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de eliminación de evidencia ${evidenceId} en actividad ${activityId}.`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `DELETE /api/v1/activities/${activityId}/evidence/${evidenceId}`,
        activityId,
        evidenceId,
        message: `Simulación exitosa: Evidencia ${evidenceId} validada para eliminación en actividad ${activityId} (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Eliminando evidencia ${evidenceId} de actividad ${activityId}...`);
    const response = await apiClient.delete(`/api/v1/activities/${activityId}/evidence/${evidenceId}`);
    return {
      deleted: true,
      activityId,
      evidenceId,
      targetEndpoint: `DELETE /api/v1/activities/${activityId}/evidence/${evidenceId}`,
      data: response.data,
      message: `Evidencia ${evidenceId} eliminada correctamente de la actividad ${activityId}.`,
    };
  }

  /**
   * Adjunta un archivo de evidencia a una actividad (soporta archivo local, texto directo o Base64).
   * Funciona transparentemente en entornos locales y contenedores Podman/Docker sin filesystem compartido.
   */
  public async uploadEvidenceFile(
    activityIdentifier: number | string,
    options: UploadEvidenceOptions | string,
    description?: string,
    dryRun?: boolean
  ): Promise<any> {
    const targetOptions: UploadEvidenceOptions =
      typeof options === 'string'
        ? { filePath: options, description }
        : options;

    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const activityId = await activityService.resolveNumericActivityId(activityIdentifier);

    let fileBuffer: Buffer;
    let fileName: string;
    let mimeType: string;

    if (targetOptions.fileContentBase64) {
      fileBuffer = Buffer.from(targetOptions.fileContentBase64, 'base64');
      fileName = targetOptions.fileName || (targetOptions.filePath ? path.basename(targetOptions.filePath) : 'evidencia.bin');
      mimeType = targetOptions.mimeType || (mime.lookup(fileName) as string) || 'application/octet-stream';
    } else if (targetOptions.content !== undefined || targetOptions.fileContent !== undefined) {
      const textContent = targetOptions.content !== undefined ? targetOptions.content : targetOptions.fileContent!;
      fileBuffer = Buffer.from(textContent, 'utf-8');
      fileName = targetOptions.fileName || (targetOptions.filePath ? path.basename(targetOptions.filePath) : 'evidencia.md');
      mimeType = targetOptions.mimeType || (mime.lookup(fileName) as string) || 'text/markdown';
    } else if (targetOptions.filePath) {
      const resolvedPath = path.resolve(targetOptions.filePath);
      if (fs.existsSync(resolvedPath)) {
        fileBuffer = fs.readFileSync(resolvedPath);
        fileName = targetOptions.fileName || path.basename(resolvedPath);
        mimeType = targetOptions.mimeType || (mime.lookup(resolvedPath) as string) || 'application/octet-stream';
      } else {
        throw new Error(
          `El archivo '${targetOptions.filePath}' no existe en el entorno del servidor MCP. ` +
          `Si el servidor está en un contenedor o cliente remoto sin acceso al disco local, envíe el contenido en 'fileContentBase64' (para PDFs/imágenes/binarios) o 'content' (para texto) junto con 'fileName' (ej. '${path.basename(targetOptions.filePath)}').`
        );
      }
    } else {
      throw new Error(
        "Debe proporcionar 'fileContentBase64' (base64 para binarios/PDF/imágenes), 'content'/'fileContent' (texto directo) o 'filePath' (ruta accesible para el servidor MCP)."
      );
    }

    const desc = targetOptions.description || description;

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de subida de evidencia para actividad ${activityId} (${fileName}).`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/activities/${activityId}/evidence/file`,
        activityId,
        fileInfo: {
          fileName,
          sizeBytes: fileBuffer.length,
          mimeType,
          description: desc || 'Sin descripción',
        },
        message: `Archivo '${fileName}' (${fileBuffer.length} bytes) validado exitosamente. No se subió a producción (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    const form = new FormData();
    form.append('file', fileBuffer, { filename: fileName, contentType: mimeType });
    if (desc) {
      form.append('description', desc);
    }

    logger.info(`[PRODUCCIÓN REAL] Subiendo evidencia '${fileName}' (${fileBuffer.length} bytes) a actividad ${activityId}...`);
    const response = await apiClient.post(`/api/v1/activities/${activityId}/evidence/file`, form, {
      headers: {
        ...form.getHeaders(),
      },
    });

    return response.data;
  }

  /**
   * Adjunta un enlace URL como evidencia (GitLab MR, Issue, Documento).
   */
  public async attachEvidenceUrl(
    activityIdentifier: number | string,
    url: string,
    description?: string,
    dryRun?: boolean
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const activityId = await activityService.resolveNumericActivityId(activityIdentifier);

    // Validación básica de URL
    new URL(url);

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de vinculación de URL para actividad ${activityId}.`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `POST /api/v1/activities/${activityId}/evidence/url`,
        activityId,
        url,
        description: description || 'Sin descripción',
        message: 'URL validada sintácticamente. No se insertó en la base productiva (Modo Dry-Run).',
      };
    }

    await authManager.getValidToken();
    const response = await apiClient.post(`/api/v1/activities/${activityId}/evidence/url`, {
      url,
      description,
    });
    return response.data;
  }
}

export const evidenceService = new EvidenceService();
