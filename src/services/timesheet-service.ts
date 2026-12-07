import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { env } from '../config/env.js';
import {
  ActivityStageProgressDto,
  CreateStageWorkEntryDto,
  ResponsibleDto,
  StageWorkEntryDto,
} from '../types/openapi.js';
import { startOfWeek, endOfWeek, startOfMonth, endOfMonth, format } from 'date-fns';
import { logger } from '../utils/logger.js';
import {
  getCurrentMexicoDate,
  resolveEffectiveWorkDate,
} from '../utils/date-utils.js';

export class TimesheetService {
  /**
   * Consulta las mini-actividades (StageWorkEntries) registradas en un stageProgressId específico (100% LECTURA).
   */
  public async getStageWorkEntries(stageProgressId: number): Promise<StageWorkEntryDto[]> {
    await authManager.getValidToken();
    try {
      logger.info(`Consultando mini-actividades del stageProgressId ${stageProgressId}...`);
      const response = await apiClient.get<StageWorkEntryDto[]>(
        `/api/v1/stage-work-entries/by-progress/${stageProgressId}`,
      );
      return response.data || [];
    } catch (error: any) {
      logger.error(
        `Error al consultar stage-work-entries de progress ${stageProgressId}:`,
        error?.response?.data || error?.message,
      );
      throw error;
    }
  }

  /**
   * Resuelve el stageProgressId activo (o último del ciclo vigente) para una actividad.
   */
  public async resolveStageProgressId(
    activityId?: number,
    explicitStageProgressId?: number,
  ): Promise<number | undefined> {
    if (explicitStageProgressId && explicitStageProgressId > 0) {
      return explicitStageProgressId;
    }
    if (!activityId) {
      return undefined;
    }

    await authManager.getValidToken();
    try {
      const historyRes = await apiClient.get<ActivityStageProgressDto[]>(
        `/api/v1/process-stages/activity/${activityId}/history`,
      );
      const history = historyRes.data || [];
      if (history.length === 0) return undefined;

      const maxCycle = Math.max(...history.map((h) => h.iterationNumber || 1));
      const inCurrentCycle = history.filter((h) => (h.iterationNumber || 1) === maxCycle);
      const activeStage = inCurrentCycle.find((h) => h.isActive) || inCurrentCycle[inCurrentCycle.length - 1];
      return activeStage?.id;
    } catch (error: any) {
      logger.warn(`No se pudo resolver stageProgressId para actividad ${activityId}: ${error?.message}`);
      return undefined;
    }
  }

  /**
   * Consulta las horas acumuladas por un responsable en un rango de fechas (100% LECTURA).
   */
  public async getHoursByResponsible(
    responsibleId?: number,
    from?: string,
    to?: string
  ): Promise<number> {
    await authManager.getValidToken();
    const targetResponsibleId = responsibleId || authManager.getResponsibleId();

    try {
      logger.info(`Consultando horas acumuladas para responsable ${targetResponsibleId} entre ${from} y ${to}...`);
      const response = await apiClient.get<number>('/api/v1/stage-work-entries/hours-by-responsible', {
        params: { responsibleId: targetResponsibleId, from, to },
      });
      return Number(response.data) || 0;
    } catch (error: any) {
      logger.error('Error al consultar horas por responsable:', error?.response?.data || error?.message);
      throw error;
    }
  }

  /**
   * Calcula el balance de trabajo semanal y mensual respecto a la capacidad institucional (100% LECTURA).
   */
  public async getWorkBalanceMetrics(
    responsibleId?: number,
    period: 'today' | 'current_week' | 'current_month' | 'custom' = 'current_week',
    startDate?: string,
    endDate?: string
  ): Promise<any> {
    await authManager.getValidToken();
    const targetResponsibleId = responsibleId || authManager.getResponsibleId();

    const todayMx = getCurrentMexicoDate();
    const [y, m, d] = todayMx.split('-').map(Number);
    const now = new Date(y, m - 1, d);
    let fromIso = '';
    let toIso = '';

    if (period === 'today') {
      fromIso = todayMx;
      toIso = todayMx;
    } else if (period === 'current_week') {
      fromIso = format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
      toIso = format(endOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    } else if (period === 'current_month') {
      fromIso = format(startOfMonth(now), 'yyyy-MM-dd');
      toIso = format(endOfMonth(now), 'yyyy-MM-dd');
    } else {
      fromIso = startDate ? startDate.substring(0, 10) : format(startOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
      toIso = endDate ? endDate.substring(0, 10) : format(endOfWeek(now, { weekStartsOn: 1 }), 'yyyy-MM-dd');
    }

    // 1. Consultar horas laboradas en el periodo
    const hoursWorkedInPeriod = await this.getHoursByResponsible(targetResponsibleId, fromIso, toIso);

    // 2. Consultar capacidad mensual del responsable
    let monthlyCapacity = 160; // Capacidad estándar por defecto
    try {
      const respInfo = await apiClient.get<ResponsibleDto>(`/api/v1/Responsibles/${targetResponsibleId}`);
      if (respInfo.data && respInfo.data.monthlyCapacity) {
        monthlyCapacity = respInfo.data.monthlyCapacity;
      }
    } catch {
      // Usar capacidad por defecto si falla la llamada
    }

    const weeklyCapacityTarget = monthlyCapacity / 4;
    const isWeek = period === 'current_week';
    const target = isWeek ? weeklyCapacityTarget : monthlyCapacity;
    const remaining = Math.max(0, target - hoursWorkedInPeriod);
    const progressPercent = Math.min(100, Math.round((hoursWorkedInPeriod / target) * 100));

    return {
      responsibleId: targetResponsibleId,
      period,
      from: fromIso,
      to: toIso,
      serverCurrentDate: todayMx,
      hoursWorkedInPeriod,
      targetCapacity: target,
      monthlyCapacityTotal: monthlyCapacity,
      remainingHoursToTarget: remaining,
      progressPercentage: progressPercent,
      isTargetMet: hoursWorkedInPeriod >= target,
    };
  }

  /**
   * Registra horas de trabajo (mini-actividad) en una etapa de actividad.
   */
  public async logWorkHours(
    data: Partial<CreateStageWorkEntryDto> & { hoursWorked: number; activityId?: number; stageProgressId?: number },
    dryRun?: boolean
  ): Promise<any> {
    // Validar fecha y horas ANTES de cualquier operación
    if (!data.hoursWorked || data.hoursWorked <= 0) {
      throw new Error('hoursWorked debe ser mayor a 0.');
    }
    const effectiveProgressDelta = data.progressDelta ?? 0;
    if (effectiveProgressDelta < -100 || effectiveProgressDelta > 100) {
      throw new Error('progressDelta debe estar entre -100 y 100.');
    }

    const effectiveDate = resolveEffectiveWorkDate(data.workDate);

    await authManager.getValidToken();
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const activeRespId = data.responsibleId || authManager.getResponsibleId();

    if (isDryRun) {
      logger.warn(`[DRY-RUN INTERCEPTOR] Simulación de captura de horas de trabajo.`);
      return {
        dryRun: true,
        status: 'SIMULATION_SUCCESS',
        targetEndpoint: `/api/v1/stage-work-entries/by-progress/${data.stageProgressId || 'AUTO_RESOLVED'}`,
        simulatedEntry: {
          hoursWorked: data.hoursWorked,
          // El backend de StageWorkEntry recibe DateOnly, no un timestamp ISO.
          workDate: effectiveDate.dateOnly,
          notes: data.notes,
          progressDelta: effectiveProgressDelta,
          responsibleId: activeRespId,
          activityId: data.activityId,
        },
        retroactiveDays: effectiveDate.retroactiveDays,
        ...(effectiveDate.retroactiveWarning ? { retroactiveWarning: effectiveDate.retroactiveWarning } : {}),
        message: `Simulación exitosa: ${data.hoursWorked} horas preparadas para registro (${effectiveDate.dateOnly}). Base de datos productiva intacta.`,
      };
    }

    const stageId = await this.resolveStageProgressId(data.activityId, data.stageProgressId);
    if (!stageId) {
      throw new Error(
        'No se encontró un stageProgressId activo para esta actividad. Avance primero a una etapa con track_advance_process_stage o especifique stageProgressId.',
      );
    }

    const response = await apiClient.post(`/api/v1/stage-work-entries/by-progress/${stageId}`, {
      responsibleId: activeRespId,
      // El contrato del backend es DateOnly (YYYY-MM-DD). La fecha ISO completa
      // se usa únicamente para resolver correctamente la fecha local y el
      // cálculo de retroactividad antes de construir el payload.
      workDate: effectiveDate.dateOnly,
      hoursWorked: data.hoursWorked,
      notes: data.notes,
      progressDelta: effectiveProgressDelta,
    });

    return {
      ...response.data,
      resolvedStageProgressId: stageId,
      effectiveWorkDate: effectiveDate.workDate,
      retroactiveDays: effectiveDate.retroactiveDays,
      ...(effectiveDate.retroactiveWarning ? { retroactiveWarning: effectiveDate.retroactiveWarning } : {}),
    };
  }
}

export const timesheetService = new TimesheetService();
