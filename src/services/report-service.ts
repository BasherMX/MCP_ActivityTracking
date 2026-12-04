import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { logger } from '../utils/logger.js';
import { getCurrentMexicoDate, getCurrentMexicoIsoWeek, getCurrentMexicoYearMonth } from '../utils/date-utils.js';
import {
  DailyHoursReportDto,
  CapacityWorkloadReportDto,
  ProjectRepositoryDto,
} from '../types/report-and-collab.types.js';

function buildQueryParams(params: Record<string, any>): URLSearchParams {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') {
          searchParams.append(key, String(item));
        }
      }
    } else {
      searchParams.append(key, String(value));
    }
  }
  return searchParams;
}

export class ReportService {
  /**
   * Obtiene el reporte diario consolidado (actividades + etapas + reuniones) y faltantes de captura.
   */
  public async getDailyReport(params?: {
    startDate?: string;
    endDate?: string;
    today?: string;
    serviceIds?: string | number;
  }): Promise<DailyHoursReportDto> {
    await authManager.getValidToken();

    const todayStr = params?.today || getCurrentMexicoDate();
    const startDateStr = params?.startDate || todayStr;
    const endDateStr = params?.endDate || todayStr;

    try {
      logger.info(`Consultando reporte diario consolidado desde ${startDateStr} hasta ${endDateStr}...`);
      const response = await apiClient.get<DailyHoursReportDto>('/api/v1/Reports/daily', {
        params: {
          startDate: startDateStr,
          endDate: endDateStr,
          today: todayStr,
          serviceIds: params?.serviceIds,
        },
      });
      return response.data;
    } catch (error: any) {
      logger.error('Error al consultar reporte diario:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Obtiene el reporte de capacidad y carga de trabajo (mensual / semanal) con verificación de cumplimiento (>60%).
   */
  public async getCapacityWorkload(params?: {
    year?: number;
    month?: number;
    projectId?: number;
    responsibleId?: number;
  }): Promise<any> {
    await authManager.getValidToken();

    const currentYm = getCurrentMexicoYearMonth();
    const targetYear = params?.year || currentYm.year;
    const targetMonth = params?.month || currentYm.month;
    const targetResponsibleId = params?.responsibleId || authManager.getResponsibleId();

    try {
      logger.info(`Consultando capacidad y carga de trabajo para ${targetYear}-${targetMonth}...`);
      const response = await apiClient.get<CapacityWorkloadReportDto>('/api/v1/Reports/capacity-workload', {
        params: {
          year: targetYear,
          month: targetMonth,
          projectId: params?.projectId,
        },
      });

      const reportData = response.data;
      const personList = reportData.personCapacities || [];
      const person = personList.find(p => p.responsibleId === targetResponsibleId) || null;

      // Cálculo de cumplimiento y alertas (umbral del 60%)
      let complianceAlert = 'SIN REGISTROS PARA EL RESPONSABLE EN EL PERIODO';
      let compliancePercentage = 0;

      if (person) {
        const nominalCapacity = person.monthlyCapacity || 160;
        const executed = person.hoursExecuted || 0;
        compliancePercentage = Math.round((executed / nominalCapacity) * 100);

        if (compliancePercentage < 60) {
          complianceAlert = `ALERTA: Cumplimiento por debajo del umbral mínimo institucional (${compliancePercentage}% de 60% esperado).`;
        } else {
          complianceAlert = `CUMPLIDO: Rendimiento adecuado (${compliancePercentage}% de capacidad).`;
        }
      }

      return {
        ...reportData,
        inspectedResponsibleId: targetResponsibleId,
        personSummary: person || null,
        compliancePercentage,
        complianceAlert,
      };
    } catch (error: any) {
      logger.error('Error al consultar capacidad y carga de trabajo:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Consulta el reporte semanal consolidado (/api/v1/Reports/weekly).
   */
  public async getWeeklyReport(params?: {
    year?: number;
    week?: number;
    projectId?: number;
    productIds?: number[];
    responsibleId?: number;
    serviceIds?: number[];
  }): Promise<any> {
    await authManager.getValidToken();
    const currentIso = getCurrentMexicoIsoWeek();
    const targetYear = params?.year || currentIso.year;
    const targetWeek = params?.week || currentIso.week;

    const searchParams = buildQueryParams({
      year: targetYear,
      week: targetWeek,
      projectId: params?.projectId,
      productIds: params?.productIds,
      responsibleId: params?.responsibleId,
      serviceIds: params?.serviceIds,
    });

    try {
      logger.info(`Consultando reporte semanal (${searchParams.toString()})...`);
      const response = await apiClient.get('/api/v1/Reports/weekly', {
        params: searchParams,
      });
      return response.data;
    } catch (error: any) {
      logger.error('Error al consultar reporte semanal:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Consulta el resumen ejecutivo (/api/v1/Reports/executive-summary) combinado con KPIs (/api/v1/Reports/activity-kpis).
   */
  public async getExecutiveSummary(params?: {
    year?: number;
    month?: number;
    week?: number;
    projectId?: number;
    responsibleId?: number;
    serviceIds?: number[];
    productIds?: number[];
  }): Promise<any> {
    await authManager.getValidToken();
    const currentYm = getCurrentMexicoYearMonth();
    const targetYear = params?.year || currentYm.year;
    const targetMonth = params?.month || currentYm.month;

    const summaryParams = buildQueryParams({
      year: targetYear,
      week: params?.week || getCurrentMexicoIsoWeek().week,
      projectId: params?.projectId,
      responsibleId: params?.responsibleId,
      serviceIds: params?.serviceIds,
      productIds: params?.productIds,
    });

    const kpiParams = buildQueryParams({
      year: targetYear,
      month: targetMonth,
      projectId: params?.projectId,
    });

    try {
      logger.info(`Consultando resumen ejecutivo y KPIs (${targetYear}-${targetMonth})...`);
      const [summaryRes, kpisRes] = await Promise.allSettled([
        apiClient.get('/api/v1/Reports/executive-summary', { params: summaryParams }),
        apiClient.get('/api/v1/Reports/activity-kpis', { params: kpiParams }),
      ]);

      return {
        year: targetYear,
        month: targetMonth,
        week: params?.week,
        executiveSummary: summaryRes.status === 'fulfilled' ? summaryRes.value.data : { error: summaryRes.reason?.message },
        activityKpis: kpisRes.status === 'fulfilled' ? kpisRes.value.data : { error: kpisRes.reason?.message },
      };
    } catch (error: any) {
      logger.error('Error al consultar resumen ejecutivo:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Compara los jobs de CI/CD de un repositorio contra los jobs estándar institucionales.
   */
  public async compareStandardCiCdJobs(repositoryId: number): Promise<any> {
    await authManager.getValidToken();

    try {
      logger.info(`Comparando jobs CI/CD estándar para el repositorio ${repositoryId}...`);
      const response = await apiClient.get(`/api/v1/StandardCiCdJobs/compare/${repositoryId}`);
      return response.data;
    } catch (error: any) {
      logger.error(`Error al comparar jobs CI/CD del repositorio ${repositoryId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Consulta los repositorios de código de un proyecto y la información CI/CD.
   */
  public async getProjectRepositories(projectId: number): Promise<ProjectRepositoryDto[]> {
    await authManager.getValidToken();

    try {
      logger.info(`Consultando repositorios para el proyecto ${projectId}...`);
      const response = await apiClient.get<ProjectRepositoryDto[]>(`/api/v1/projects/${projectId}/repositories`);
      return response.data || [];
    } catch (error: any) {
      logger.error(`Error al consultar repositorios del proyecto ${projectId}:`, error?.response?.data || error?.message);
      throw error;
    }
  }
}

export const reportService = new ReportService();
