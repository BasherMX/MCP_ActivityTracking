import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { logger } from '../utils/logger.js';
import { getCurrentMexicoYearMonth } from '../utils/date-utils.js';

export interface PerformanceSuggestionsResult {
  responsibleId: number;
  year: number;
  month: number;
  suggestions: unknown;
}

export class PerformanceService {
  /**
   * Consulta las sugerencias de evaluación de desempeño para un responsable en un año y mes específicos.
   */
  public async getPerformanceSuggestions(
    responsibleId?: number,
    year?: number,
    month?: number
  ): Promise<PerformanceSuggestionsResult> {
    await authManager.getValidToken();

    const targetResponsibleId = responsibleId || authManager.getResponsibleId();
    const currentYm = getCurrentMexicoYearMonth();
    const targetYear = year || currentYm.year;
    const targetMonth = month || currentYm.month;

    try {
      logger.info(
        `Consultando sugerencias de evaluación de desempeño para responsable ${targetResponsibleId} (${targetYear}-${targetMonth})...`
      );
      const response = await apiClient.get(
        `/api/v1/PerformanceEvaluations/suggestions/${targetResponsibleId}/${targetYear}/${targetMonth}`
      );
      return {
        responsibleId: targetResponsibleId,
        year: targetYear,
        month: targetMonth,
        suggestions: response.data,
      };
    } catch (error: any) {
      logger.error(
        'Error al consultar sugerencias de evaluación de desempeño:',
        error?.response?.data || error?.message
      );
      throw error;
    }
  }
}

export const performanceService = new PerformanceService();
