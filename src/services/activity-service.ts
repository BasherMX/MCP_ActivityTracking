import { apiClient } from "./api-client.js";
import { authManager } from "./auth-manager.js";
import { env } from "../config/env.js";
import {
  ActivityListDto,
  ActivityDto,
  CreateActivityDto,
  UpdateActivityDto,
  AdHocStageProgressDto,
  CompleteActivityDto,
  CancelActivityDto,
  ActivityStageProgressDto,
} from "../types/openapi.js";
import { catalogService } from "./catalog-service.js";
import { timesheetService } from "./timesheet-service.js";
import { logger } from "../utils/logger.js";
import {
  getCurrentMexicoDateTimeIso,
  resolveEffectiveWorkDate,
} from "../utils/date-utils.js";
import { normalizeName } from "../utils/person-resolver.js";

export interface StageWorkEntryInput {
  notes?: string;
  hoursWorked: number;
  progressDelta?: number;
  workDate?: string;
  responsibleId: number;
}

export class ActivityService {
  /**
   * Consulta las actividades asignadas a un responsable o donde participa como colaborador de etapa (100% LECTURA).
   */
  public async getMyActivities(
    responsibleId?: number,
    statusFilter?: string,
    projectIdFilter?: number,
  ): Promise<any[]> {
    await authManager.getValidToken();
    const targetResponsibleId = responsibleId || authManager.getResponsibleId();

    try {
      logger.info(
        `Consultando actividades asignadas al responsable ${targetResponsibleId}...`,
      );
      const [response, responsibles] = await Promise.all([
        apiClient.get<ActivityListDto[]>(
          `/api/v1/Activities/by-responsible/${targetResponsibleId}`,
        ),
        catalogService.getResponsibles(),
      ]);
      let activities = response.data || [];

      if (statusFilter && statusFilter !== "All") {
        const query = statusFilter.toLowerCase();
        activities = activities.filter(
          (a) => a.status?.toLowerCase() === query,
        );
      }

      if (projectIdFilter) {
        const projects = await catalogService.getProjects();
        const project = projects.find((p: any) => p.id === projectIdFilter);
        if (project?.name) {
          const queryName = project.name.toLowerCase();
          activities = activities.filter((a) =>
            a.projectName?.toLowerCase().includes(queryName),
          );
        }
      }

      const targetRespObj = responsibles.find(
        (r) => r.id === targetResponsibleId,
      );
      const targetName =
        targetRespObj?.fullName ||
        (targetResponsibleId === authManager.getResponsibleId()
          ? authManager.getResponsibleName()
          : "");
      const normTargetName = targetName ? normalizeName(targetName) : "";

      const verifiedActivities = await Promise.all(
        activities.map(async (act) => {
          const rawRespId = (act as any).responsibleId;
          const isMainById =
            typeof rawRespId === "number" && rawRespId === targetResponsibleId;
          const isMainByName =
            normTargetName !== "" &&
            act.responsibleName &&
            normalizeName(act.responsibleName) === normTargetName;

          if (isMainById || isMainByName) {
            return {
              ...act,
              roleInActivity: "responsible" as const,
            };
          }

          // Verificar si el usuario participa como colaborador o asignado en alguna etapa
          const history = await this.getProcessStageHistory(act.id);
          const collabStages = history.filter(
            (stage) =>
              stage.assignedToId === targetResponsibleId ||
              (Array.isArray(stage.collaborators) &&
                stage.collaborators.some(
                  (c: any) => c.responsibleId === targetResponsibleId,
                )),
          );

          if (collabStages.length === 0) {
            return null;
          }

          return {
            ...act,
            roleInActivity: "collaborator" as const,
            collaborationStages: collabStages.map((s) => ({
              stageProgressId: s.id,
              stageId: s.stageId,
              stageName: s.stageName,
              iterationNumber: s.iterationNumber,
              actualHours: s.actualHours,
              isActive: s.isActive,
            })),
          };
        }),
      );

      const filtered = verifiedActivities.filter(
        (a): a is NonNullable<typeof a> => a !== null,
      );
      logger.info(
        `Se recuperaron ${filtered.length} actividades verificadas (de ${activities.length} devueltas por la API).`,
      );
      return filtered;
    } catch (error: any) {
      logger.error(
        "Error al consultar actividades por responsable:",
        error?.response?.data || error?.message,
      );
      throw error;
    }
  }

  private allActivitiesCache:
    | (ActivityListDto & { responsibleName?: string })[]
    | null = null;
  private allActivitiesTimestamp = 0;
  private readonly CACHE_TTL = 30 * 1000; // 30 segundos

  public invalidateActivitiesCache(): void {
    this.allActivitiesCache = null;
    this.allActivitiesTimestamp = 0;
  }

  /**
   * Obtiene todas las actividades del sistema en memoria con caché rápido (30s).
   * Usa el endpoint unificado GET /api/v1/Activities para evitar N+1, con fallback si falla.
   */
  public async getAllActivities(
    forceRefresh = false,
  ): Promise<(ActivityListDto & { responsibleName?: string })[]> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.allActivitiesCache &&
      now - this.allActivitiesTimestamp < this.CACHE_TTL
    ) {
      return this.allActivitiesCache;
    }

    await authManager.getValidToken();

    try {
      const response = await apiClient.get<ActivityListDto[]>('/api/v1/Activities');
      if (Array.isArray(response.data)) {
        const mapped = response.data.map((act) => ({
          ...act,
          responsibleName: act.responsibleName || "Desconocido",
        }));
        this.allActivitiesCache = mapped;
        this.allActivitiesTimestamp = now;
        return mapped;
      }
    } catch (err: any) {
      logger.warn(`GET /api/v1/Activities falló (${err?.message}), usando fallback por responsable.`);
    }

    const responsibles = await catalogService.getResponsibles();
    const allActs: (ActivityListDto & { responsibleName?: string })[] = [];
    await Promise.all(
      responsibles.map(async (resp) => {
        try {
          const res = await apiClient.get<ActivityListDto[]>(
            `/api/v1/Activities/by-responsible/${resp.id}`,
          );
          const acts = res.data || [];
          for (const act of acts) {
            allActs.push({
              ...act,
              responsibleName:
                resp.fullName || act.responsibleName || "Desconocido",
            });
          }
        } catch {}
      }),
    );

    this.allActivitiesCache = allActs;
    this.allActivitiesTimestamp = now;
    return allActs;
  }

  /**
   * Resuelve un identificador de actividad (numérico 9758 o clave 'CI095', 'G114', 'actividad G114') a su ID numérico real.
   */
  public async resolveNumericActivityId(
    identifier: number | string,
  ): Promise<number> {
    if (typeof identifier === "number") {
      return identifier;
    }
    const rawStr = String(identifier).trim();
    if (/^\d+$/.test(rawStr)) {
      return parseInt(rawStr, 10);
    }

    const keyMatch = rawStr.match(/\b([A-Za-z]{1,5}[-_]?\d{1,5})\b/);
    const targetKey = keyMatch ? keyMatch[1] : rawStr;
    const cleanKey = targetKey.toUpperCase().replace(/[-_]/g, "");

    const allActivities = await this.getAllActivities();

    const exactMatch = allActivities.find((a) => {
      const actKeyClean =
        a.activityId?.toUpperCase().replace(/[-_]/g, "") || "";
      return (
        actKeyClean === cleanKey ||
        a.activityId?.toUpperCase() === targetKey.toUpperCase()
      );
    });
    if (exactMatch) return exactMatch.id;

    const numMatch = rawStr.match(/\b(\d{3,6})\b/);
    if (numMatch) {
      const targetId = parseInt(numMatch[1], 10);
      const byId = allActivities.find((a) => a.id === targetId);
      if (byId) return byId.id;
    }

    const partialMatch = allActivities.find((a) => {
      const actKeyClean =
        a.activityId?.toUpperCase().replace(/[-_]/g, "") || "";
      return actKeyClean.includes(cleanKey) || cleanKey.includes(actKeyClean);
    });
    if (partialMatch) return partialMatch.id;

    throw new Error(
      `No se encontró la actividad '${identifier}' (clave: '${targetKey}') en el sistema.`,
    );
  }

  /**
   * Buscador global de actividades por clave, descripción o texto libre en todo el sistema.
   */
  public async searchActivities(
    query?: string,
    responsibleName?: string,
    statusFilter?: string,
    limit = 20,
  ): Promise<any[]> {
    const allActivities = await this.getAllActivities();

    const rawQuery = (query || "").trim().toLowerCase();
    const keyMatch = (query || "").match(/\b([A-Za-z]{1,5}[-_]?\d{1,5})\b/i);
    const candidateKey = keyMatch
      ? keyMatch[1].toUpperCase().replace(/[-_]/g, "")
      : null;
    const numMatch = (query || "").match(/\b(\d{2,6})\b/);
    const candidateNum = numMatch ? numMatch[1] : null;

    const stopWords = new Set([
      "la",
      "el",
      "los",
      "las",
      "un",
      "una",
      "de",
      "del",
      "en",
      "para",
      "por",
      "esta",
      "este",
      "actividad",
      "tarea",
    ]);
    const queryTokens = rawQuery
      .split(/[\s,.-]+/)
      .filter((w) => w.length > 0 && !stopWords.has(w));

    const qResp = responsibleName ? normalizeName(responsibleName) : null;

    const scored: { act: any; score: number }[] = [];

    for (const act of allActivities) {
      if (
        statusFilter &&
        statusFilter !== "All" &&
        act.status?.toLowerCase() !== statusFilter.toLowerCase()
      ) {
        continue;
      }

      if (qResp) {
        const respText = normalizeName(act.responsibleName || "");
        if (!respText.includes(qResp)) continue;
      }

      if (!query || rawQuery === "") {
        scored.push({ act, score: 1 });
        continue;
      }

      const actKey = act.activityId
        ? act.activityId.toUpperCase().replace(/[-_]/g, "")
        : "";
      const actKeyRaw = (act.activityId || "").toLowerCase();
      const desc = (act.description || "").toLowerCase();
      const proj = (act.projectName || "").toLowerCase();
      const idStr = String(act.id);

      let score = 0;

      if (candidateKey && actKey === candidateKey) {
        score += 100;
      } else if (candidateKey && actKey.includes(candidateKey)) {
        score += 50;
      }

      if (candidateNum && idStr === candidateNum) {
        score += 80;
      } else if (candidateNum && actKeyRaw.includes(candidateNum)) {
        score += 60;
      }

      for (const token of queryTokens) {
        if (actKeyRaw.includes(token)) score += 40;
        if (desc.includes(token)) score += 20;
        if (proj.includes(token)) score += 10;
      }

      if (score > 0) {
        scored.push({ act, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((s) => s.act);
  }

  /**
   * Obtiene el detalle completo de una actividad por su ID numérico o clave (100% LECTURA).
   */
  public async getActivityDetail(
    idOrKey: number | string,
  ): Promise<ActivityDto> {
    const id = await this.resolveNumericActivityId(idOrKey);
    await authManager.getValidToken();

    try {
      logger.info(`Consultando detalle de la actividad ${id}...`);
      const response = await apiClient.get<ActivityDto>(
        `/api/v1/Activities/${id}`,
      );
      return response.data;
    } catch (error: any) {
      logger.error(
        `Error al consultar detalle de la actividad ${id}:`,
        error?.response?.data || error?.message,
      );
      throw error;
    }
  }

  /**
   * Obtiene las etapas de avance de una actividad (100% LECTURA).
   */
  public async getActivityStages(
    activityId: number,
  ): Promise<AdHocStageProgressDto[]> {
    await authManager.getValidToken();

    try {
      const response = await apiClient.get<AdHocStageProgressDto[]>(
        `/api/v1/activities/${activityId}/stages/progress`,
      );
      return response.data || [];
    } catch (error: any) {
      logger.error(
        `Error al consultar etapas de la actividad ${activityId}:`,
        error?.response?.data || error?.message,
      );
      throw error;
    }
  }

  /**
   * Registra una nueva actividad.
   */
  public async createActivity(
    data: CreateActivityDto,
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (!data.responsibleId) {
      data.responsibleId = authManager.getResponsibleId();
    }
    if (!data.serviceId) {
      data.serviceId = authManager.getDefaultServiceId();
    }

    if (!data.productId) {
      throw new Error(
        "No se puede registrar una actividad sin productId. Selecciona un producto para habilitar el seguimiento por etapas.",
      );
    }

    if (data.productId) {
      const products = await catalogService.getProducts();
      const product = products.find((item) => item.id === data.productId);
      if (!product) {
        throw new Error(
          `El producto ${data.productId} no existe en el catálogo activo.`,
        );
      }
      if (
        product.serviceId &&
        data.serviceId &&
        product.serviceId !== data.serviceId
      ) {
        throw new Error(
          `El producto ${data.productId} pertenece al servicio ${product.serviceId}, no al servicio ${data.serviceId}.`,
        );
      }
    }

    const projects = await catalogService.getProjects();
    const services = await catalogService.getServices();
    const projectName =
      projects.find((p: any) => p.id === data.projectId)?.name || "Desconocido";
    const serviceName =
      services.find((s: any) => s.id === data.serviceId)?.name || "Desconocido";

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de creación de actividad activa.`,
      );
      logger.info(`[DRY-RUN PAYLOAD]:`, JSON.stringify(data, null, 2));

      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: "POST /api/v1/Activities",
        simulatedActivityId: Math.floor(Math.random() * 9000) + 1000,
        resolvedMetadata: {
          projectId: data.projectId,
          projectName,
          serviceId: data.serviceId,
          serviceName,
          type: data.type,
          priority: data.priority,
          responsibleId: data.responsibleId,
          estimatedHours: data.estimatedHours,
          status: "Pending",
          progressPercentage: 0,
        },
        payloadPrepared: data,
        message:
          "Validación de esquema y lógica exitosa. No se registraron datos en la base productiva (Modo Dry-Run).",
      };
    }

    await authManager.getValidToken();
    logger.info(`[PRODUCCIÓN REAL] Ejecutando POST /api/v1/Activities...`);
    const response = await apiClient.post<ActivityDto>(
      "/api/v1/Activities",
      data,
    );
    this.invalidateActivitiesCache();
    return response.data;
  }

  /**
   * Actualiza el avance, estado o campos de una actividad (permite actividades de cualquier responsable).
   */
  public async updateActivity(
    idOrKey: number | string,
    data: UpdateActivityDto,
    dryRun?: boolean,
  ): Promise<any> {
    const id = await this.resolveNumericActivityId(idOrKey);
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de actualización de actividad ${id}.`,
      );
      logger.info(`[DRY-RUN PAYLOAD]:`, JSON.stringify(data, null, 2));

      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `PUT /api/v1/Activities/${id}`,
        activityId: id,
        updatedFields: data,
        message: `Validación exitosa para actualizar la actividad ${id}. No se realizaron cambios en producción (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    const existing = await this.getActivityDetail(id);
    const payload: Record<string, any> = {
      description: data.description ?? existing.description,
      type: data.type ?? existing.type,
      priority: data.priority ?? existing.priority,
      projectId: data.projectId ?? existing.projectId,
      serviceId: data.serviceId ?? existing.serviceId,
      responsibleId: data.responsibleId ?? existing.responsibleId,
      productId: data.productId ?? existing.productId,
      estimatedHours: data.estimatedHours ?? existing.estimatedHours,
      notes: data.notes ?? existing.notes,
      estimatedStartDate: data.estimatedStartDate ?? existing.estimatedStartDate,
      estimatedDeliveryDate: data.estimatedDeliveryDate ?? existing.estimatedDeliveryDate,
      actualStartDate: data.actualStartDate ?? existing.actualStartDate,
      actualCompletionDate: data.actualCompletionDate ?? existing.actualCompletionDate,
      productApplicable: data.productApplicable ?? existing.productApplicable,
      support: data.support ?? existing.support,
    };
    const response = await apiClient.put<ActivityDto>(
      `/api/v1/Activities/${id}`,
      payload,
    );
    this.invalidateActivitiesCache();
    return response.data;
  }

  /**
   * Concluye y cierra formalmente una actividad cerrando su última etapa de proceso.
   */
  public async closeActivity(
    idOrKey: number | string,
    notes?: string,
    actualCompletionDate?: string,
    dryRun?: boolean,
    force = false,
  ): Promise<any> {
    const id = await this.resolveNumericActivityId(idOrKey);
    await authManager.getValidToken();
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const nowIso = actualCompletionDate || getCurrentMexicoDateTimeIso();

    let detail: ActivityDto | null = null;
    if (!isDryRun || !force) {
      try {
        detail = await this.getActivityDetail(id);
      } catch (e: any) {
        logger.warn(
          `No se pudo consultar detalle previo de la actividad ${id}: ${e?.message}`,
        );
      }
    }

    const currentProgress = detail?.progressPercentage ?? 0;
    const activityKey = detail?.activityId || String(id);

    if (detail && currentProgress < 100 && !force) {
      const blockedMsg = `No es posible cerrar la actividad ${activityKey} ('${detail.description || id}'): su progreso actual es del ${currentProgress}%. Es obligatorio que la actividad esté al 100% de avance para poder cerrarla. Registre tiempo por etapa con 'progressDelta' mediante track_log_work_hours o track_advance_process_stage hasta completar el 100%.`;
      logger.warn(`[VALIDACIÓN BLOQUEADA] ${blockedMsg}`);

      if (isDryRun) {
        return {
          dryRun: true,
          status: "VALIDATION_BLOCKED",
          activityId: id,
          activityKey,
          currentProgress,
          requiredProgress: 100,
          error: blockedMsg,
          message: `[Validación Bloqueada] La actividad tiene ${currentProgress}% de avance acumulado. Para cerrarla debe alcanzar el 100%.`,
        };
      }
      throw new Error(blockedMsg);
    }

    const payload: CompleteActivityDto = {
      actualCompletionDate: nowIso,
      notes: notes || "Actividad concluida formalmente",
    };

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de conclusión y cierre de actividad ${id}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `POST /api/v1/process-stages/activity/${id}/complete`,
        activityId: id,
        activityKey,
        currentProgress: detail ? currentProgress : 100,
        appliedChanges: payload,
        message: `Simulación de cierre exitosa: La actividad ${activityKey} tiene ${detail ? currentProgress : 100}% de avance (completa), cerrará su etapa activa y el backend la marcará como Completed. Base de datos productiva intacta.`,
      };
    }

    logger.info(
      `[PRODUCCIÓN REAL] Ejecutando POST /api/v1/process-stages/activity/${id}/complete...`,
    );
    const response = await apiClient.post(
      `/api/v1/process-stages/activity/${id}/complete`,
      payload,
    );
    this.invalidateActivitiesCache();
    return response.data;
  }

  /**
   * Cancela una actividad activa cerrando su etapa sin marcarla como completada.
   */
  public async cancelActivity(
    idOrKey: number | string,
    reason?: string,
    dryRun?: boolean,
  ): Promise<any> {
    const id = await this.resolveNumericActivityId(idOrKey);
    await authManager.getValidToken();
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    const payload: CancelActivityDto = {
      reason: reason || undefined,
    };

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de cancelación de actividad ${id}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `POST /api/v1/process-stages/activity/${id}/cancel`,
        activityId: id,
        reason,
        message: `Simulación de cancelación exitosa: La actividad ${id} cerrará su etapa activa sin completarse y pasará a estado Cancelled. Base de datos productiva intacta.`,
      };
    }

    logger.info(
      `[PRODUCCIÓN REAL] Ejecutando POST /api/v1/process-stages/activity/${id}/cancel...`,
    );
    const response = await apiClient.post(
      `/api/v1/process-stages/activity/${id}/cancel`,
      payload,
    );
    this.invalidateActivitiesCache();
    return response.data;
  }

  /**
   * Reabre una actividad previamente completada o cancelada, reactivando su última etapa.
   */
  public async reopenActivity(
    idOrKey: number | string,
    dryRun?: boolean,
  ): Promise<any> {
    const id = await this.resolveNumericActivityId(idOrKey);
    await authManager.getValidToken();
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de reapertura de actividad ${id}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `POST /api/v1/process-stages/activity/${id}/reopen`,
        activityId: id,
        message: `Simulación de reapertura exitosa: La actividad ${id} reabrirá su última etapa cerrada y regresará a InProgress/Pending. Base de datos productiva intacta.`,
      };
    }

    logger.info(
      `[PRODUCCIÓN REAL] Ejecutando POST /api/v1/process-stages/activity/${id}/reopen...`,
    );
    const response = await apiClient.post(
      `/api/v1/process-stages/activity/${id}/reopen`,
      {},
    );
    this.invalidateActivitiesCache();
    return response.data;
  }

  /**
   * Obtiene la etapa del proceso actualmente activa para una actividad (100% LECTURA).
   */
  public async getCurrentProcessStage(
    idOrKey: number | string,
  ): Promise<ActivityStageProgressDto | null> {
    const id = await this.resolveNumericActivityId(idOrKey);
    await authManager.getValidToken();
    try {
      const response = await apiClient.get<ActivityStageProgressDto>(
        `/api/v1/process-stages/activity/${id}/current`,
      );
      return response.data;
    } catch (error: any) {
      logger.error(
        `Error al consultar etapa activa actual de actividad ${id}:`,
        error?.response?.data || error?.message,
      );
      return null;
    }
  }

  public async getProcessStagesByProduct(productId: number): Promise<any[]> {
    await authManager.getValidToken();
    try {
      const response = await apiClient.get(
        `/api/v1/process-stages/by-product/${productId}`,
      );
      return response.data || [];
    } catch (error: any) {
      logger.error(
        `Error al consultar etapas del producto ${productId}:`,
        error.message,
      );
      return [];
    }
  }

  /**
   * Consulta el historial de etapas recorridas por una actividad.
   */
  public async getProcessStageHistory(
    activityId: number,
  ): Promise<ActivityStageProgressDto[]> {
    await authManager.getValidToken();
    try {
      const response = await apiClient.get<ActivityStageProgressDto[]>(
        `/api/v1/process-stages/activity/${activityId}/history`,
      );
      return response.data || [];
    } catch (error: any) {
      logger.error(
        `Error al consultar historial de etapas para actividad ${activityId}:`,
        error.message,
      );
      return [];
    }
  }

  /**
   * Avanza una actividad a una etapa del proceso.
   * Si la etapa ya existe en el ciclo actual y forceNewCycle es false, reutiliza su stageProgressId
   * para permitir registrar múltiples mini-actividades sin cerrar el ciclo vigente ni abrir uno nuevo.
   */
  public async advanceProcessStage(
    activityId: number,
    stageId: number,
    assignedToId?: number,
    notes?: string,
    dryRun?: boolean,
    forceNewCycle = false,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const effectiveAssignedToId =
      assignedToId || authManager.getResponsibleId();

    const history = await this.getProcessStageHistory(activityId);
    const maxCycle =
      history.length > 0
        ? Math.max(...history.map((h) => h.iterationNumber || 1))
        : 1;
    const existingInCurrentCycle = history.find(
      (h) => (h.iterationNumber || 1) === maxCycle && h.stageId === stageId,
    );

    if (existingInCurrentCycle && !forceNewCycle) {
      logger.info(
        `Reutilizando stageProgressId ${existingInCurrentCycle.id} de la etapa ${stageId} en el Ciclo ${maxCycle} (sin abrir nuevo ciclo).`,
      );
      return {
        ...existingInCurrentCycle,
        dryRun: isDryRun,
        reusedExistingCycleStage: true,
        cycleNumber: maxCycle,
        message: `Etapa ${existingInCurrentCycle.stageName || stageId} reutilizada en el Ciclo ${maxCycle} (stageProgressId=${existingInCurrentCycle.id}). Puedes registrar múltiples mini-actividades sin abrir un nuevo ciclo.`,
      };
    }

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de avance de etapa para actividad ${activityId}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `POST /api/v1/process-stages/activity/${activityId}/advance`,
        activityId,
        stageId,
        assignedToId: effectiveAssignedToId,
        notes,
        cycleNumber: forceNewCycle ? maxCycle + 1 : maxCycle,
        reusedExistingCycleStage: false,
        message: `Simulación exitosa: Avance a etapa ${stageId} preparado. No se modificó la base de datos (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    logger.info(
      `[PRODUCCIÓN REAL] Avanzando actividad ${activityId} a la etapa ${stageId}...`,
    );
    const response = await apiClient.post(
      `/api/v1/process-stages/activity/${activityId}/advance`,
      {
        stageId,
        assignedToId: effectiveAssignedToId,
        notes,
      },
    );
    this.invalidateActivitiesCache();
    return {
      ...response.data,
      reusedExistingCycleStage: false,
      cycleNumber: response.data?.iterationNumber || maxCycle,
    };
  }

  /**
   * Registra múltiples mini-actividades (StageWorkEntries) y colaboradores en una etapa,
   * validando ANTES de mutar que todas las entradas sean válidas y que el avance acumulado no supere 100%.
   */
  public async registerStageWorkEntries(params: {
    activityId: number;
    stageProgressId?: number;
    stageAssignedToId?: number;
    existingCollaboratorIds?: number[];
    entries: StageWorkEntryInput[];
    autoDistributeProgress?: boolean;
    dryRun?: boolean;
  }): Promise<any> {
    const {
      activityId,
      stageProgressId,
      stageAssignedToId,
      existingCollaboratorIds = [],
      entries,
      autoDistributeProgress = false,
      dryRun,
    } = params;
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (!entries || entries.length === 0) {
      throw new Error(
        "Debe proporcionar al menos una mini-actividad en workEntries.",
      );
    }

    // 1. Validación previa completa ANTES de cualquier escritura
    const validatedEntries = entries.map((entry, idx) => {
      if (!entry.hoursWorked || entry.hoursWorked <= 0) {
        throw new Error(
          `La mini-actividad #${idx + 1} debe tener hoursWorked > 0.`,
        );
      }
      if (
        entry.progressDelta !== undefined &&
        (entry.progressDelta < 0 || entry.progressDelta > 100)
      ) {
        throw new Error(
          `La mini-actividad #${idx + 1} tiene progressDelta inválido (${entry.progressDelta}). Debe estar entre 0 y 100.`,
        );
      }
      const effectiveDate = resolveEffectiveWorkDate(entry.workDate);
      return {
        ...entry,
        effectiveWorkDate: effectiveDate.workDate,
        retroactiveDays: effectiveDate.retroactiveDays,
        retroactiveWarning: effectiveDate.retroactiveWarning,
      };
    });

    const detail = await this.getActivityDetail(activityId);
    const currentProgress = Number(detail?.progressPercentage ?? 0);

    const explicitSum = validatedEntries.reduce(
      (sum, e) => sum + (e.progressDelta !== undefined ? e.progressDelta : 0),
      0,
    );
    const entriesWithoutDelta = validatedEntries.filter(
      (e) => e.progressDelta === undefined,
    );

    if (autoDistributeProgress && entriesWithoutDelta.length > 0) {
      const remaining = Math.max(
        0,
        Math.round((100 - currentProgress - explicitSum) * 100) / 100,
      );
      const count = entriesWithoutDelta.length;
      const base = Math.floor((remaining * 100) / count) / 100;
      let leftover = Math.round((remaining - base * count) * 100) / 100;

      for (let i = 0; i < entriesWithoutDelta.length; i++) {
        const extra = i === entriesWithoutDelta.length - 1 ? leftover : 0;
        entriesWithoutDelta[i].progressDelta =
          Math.round((base + extra) * 100) / 100;
      }
    }

    const totalDelta = validatedEntries.reduce(
      (sum, e) => sum + (e.progressDelta ?? 0),
      0,
    );
    if (currentProgress + totalDelta > 100.01) {
      throw new Error(
        `El progreso acumulado superaría el 100%: progreso actual=${currentProgress}%, suma de mini-actividades=${totalDelta}% (total=${currentProgress + totalDelta}%).`,
      );
    }

    // 2. Resolver stageProgressId si no fue pasado explícitamente
    let targetProgressId = stageProgressId;
    let resolvedStageAssignedToId = stageAssignedToId;
    const knownCollaborators = new Set<number>(existingCollaboratorIds);

    if (!targetProgressId && !isDryRun) {
      const history = await this.getProcessStageHistory(activityId);
      const maxCycle =
        history.length > 0
          ? Math.max(...history.map((h) => h.iterationNumber || 1))
          : 1;
      const inCycle = history.filter(
        (h) => (h.iterationNumber || 1) === maxCycle,
      );
      const activeOrLast =
        inCycle.find((h) => h.isActive) || inCycle[inCycle.length - 1];
      targetProgressId = activeOrLast?.id;
      if (activeOrLast?.assignedToId)
        resolvedStageAssignedToId = activeOrLast.assignedToId;
      for (const c of activeOrLast?.collaborators || []) {
        if (c.responsibleId) knownCollaborators.add(c.responsibleId);
      }
    }

    if (!targetProgressId && !isDryRun) {
      throw new Error(
        `La actividad ${activityId} no tiene una etapa activa o registrada en el ciclo actual. Avance a una etapa primero.`,
      );
    }

    // 3. Registrar colaboradores distintos al responsable principal de la etapa
    const collaboratorsAdded: any[] = [];
    for (const entry of validatedEntries) {
      const respId = entry.responsibleId;
      if (
        respId &&
        respId !== resolvedStageAssignedToId &&
        !knownCollaborators.has(respId)
      ) {
        knownCollaborators.add(respId);
        if (targetProgressId) {
          try {
            const collabRes = await this.addStageCollaborator(
              targetProgressId,
              respId,
              isDryRun,
            );
            collaboratorsAdded.push({
              responsibleId: respId,
              result: collabRes,
            });
          } catch (err: any) {
            logger.warn(
              `Aviso al agregar colaborador ${respId} en etapa ${targetProgressId}: ${err?.message}`,
            );
          }
        } else if (isDryRun) {
          collaboratorsAdded.push({
            responsibleId: respId,
            dryRun: true,
            status: "SIMULATION_SUCCESS",
          });
        }
      }
    }

    // 4. Registrar cada mini-actividad (StageWorkEntry)
    const entriesLogged: any[] = [];
    for (const entry of validatedEntries) {
      const res = await timesheetService.logWorkHours(
        {
          activityId,
          stageProgressId: targetProgressId,
          hoursWorked: entry.hoursWorked,
          workDate: entry.effectiveWorkDate,
          notes: entry.notes,
          progressDelta: entry.progressDelta ?? 0,
          responsibleId: entry.responsibleId,
        },
        isDryRun,
      );
      entriesLogged.push(res);
    }

    const totalHoursLogged =
      Math.round(
        validatedEntries.reduce((sum, e) => sum + e.hoursWorked, 0) * 100,
      ) / 100;

    return {
      dryRun: isDryRun,
      status: isDryRun ? "SIMULATION_SUCCESS" : "SUCCESS",
      activityId,
      stageProgressId: targetProgressId || "AUTO_RESOLVED",
      entriesCount: entriesLogged.length,
      totalHoursLogged,
      totalProgressDelta: totalDelta,
      previousProgress: currentProgress,
      estimatedNewProgress: Math.min(
        100,
        Math.round((currentProgress + totalDelta) * 100) / 100,
      ),
      collaboratorsAdded,
      entriesLogged,
    };
  }

  /**
   * Avanza secuencialmente TODAS las etapas pendientes de una actividad hasta la etapa final.
   */
  public async advanceAllProcessStages(
    activityId: number,
    assignedToId?: number,
    notes?: string,
    dryRun?: boolean,
    productId?: number,
    completeOnFinish = false,
    autoDistributeProgress = false,
    totalHours?: number,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const effectiveAssignedToId =
      assignedToId || authManager.getResponsibleId();

    logger.info(
      `Avanzando automáticamente todas las etapas para la actividad ${activityId}...`,
    );

    let stages: any[] = [];
    let detail: ActivityDto | null = null;
    try {
      if (productId) {
        stages = await this.getProcessStagesByProduct(productId);
      } else if (!isDryRun) {
        detail = await this.getActivityDetail(activityId);
        if (detail && detail.productId) {
          stages = await this.getProcessStagesByProduct(detail.productId);
        }
      }
    } catch {
      // Ignorar fallo al obtener detalle
    }

    if (!stages || stages.length === 0) {
      return {
        dryRun: isDryRun,
        activityId,
        stagesAdvancedCount: 0,
        message: `Simulación/Ejecución: No se requirieron etapas adicionales de proceso o la actividad no tiene producto asignado.`,
      };
    }

    const currentProgress = detail?.progressPercentage ?? 0;
    const shouldDistribute = autoDistributeProgress || completeOnFinish;
    const remainingProgress = Math.max(0, 100 - currentProgress);

    const stageCount = stages.length;
    const baseDelta =
      stageCount > 0 ? Math.floor(remainingProgress / stageCount) : 0;
    let remainder = stageCount > 0 ? remainingProgress % stageCount : 0;
    const baseHours = totalHours
      ? Number((totalHours / stageCount).toFixed(2))
      : undefined;

    const results = [];
    let accumulatedSimulatedProgress = currentProgress;
    let hasTimeLogError = false;
    const nowMxIso = getCurrentMexicoDateTimeIso();

    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i];
      const sId = stage.id || stage.stageId;
      if (!sId) continue;

      let deltaForStage = 0;
      if (shouldDistribute) {
        deltaForStage = baseDelta + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder--;
        accumulatedSimulatedProgress = Math.min(
          100,
          accumulatedSimulatedProgress + deltaForStage,
        );
      }

      const stageNotes = notes || `Avance a etapa: ${stage.name || sId}`;
      const res = await this.advanceProcessStage(
        activityId,
        sId,
        effectiveAssignedToId,
        stageNotes,
        dryRun,
      );

      let logRes = null;
      if (shouldDistribute && deltaForStage > 0) {
        const stageProgressId = res?.id || res?.stageProgressId;
        const hoursToLog = baseHours || (i === 0 ? 0.5 : 1.0);
        try {
          logRes = await timesheetService.logWorkHours(
            {
              activityId,
              stageProgressId: isDryRun ? undefined : stageProgressId,
              hoursWorked: hoursToLog,
              workDate: nowMxIso,
              notes: `Trabajo registrado en etapa '${stage.name || sId}' (+${deltaForStage}% avance)`,
              progressDelta: deltaForStage,
              responsibleId: effectiveAssignedToId,
            },
            dryRun,
          );
        } catch (err: any) {
          hasTimeLogError = true;
          logger.warn(
            `No se pudo registrar tiempo para etapa ${sId}: ${err?.message}`,
          );
        }
      }

      results.push({
        stageId: sId,
        stageName: stage.name,
        progressDelta: deltaForStage,
        accumulatedProgress: accumulatedSimulatedProgress,
        advanceResult: res,
        timeLogResult: logRes,
      });
    }

    if (completeOnFinish) {
      if (!isDryRun && hasTimeLogError) {
        return {
          dryRun: isDryRun,
          status: "PARTIAL_SUCCESS",
          activityId,
          stagesAdvancedCount: results.length,
          stagesAdvanced: results,
          finalProgress: accumulatedSimulatedProgress,
          message: `Se avanzaron ${results.length} etapas, pero falló el registro de horas en al menos una etapa. No se forzó el cierre de la actividad ${activityId}.`,
        };
      }
      const closeRes = await this.closeActivity(
        activityId,
        notes ||
          "Conclusión automática de actividad tras avanzar todas las etapas y alcanzar el 100% de avance",
        undefined,
        dryRun,
        isDryRun,
      );
      return {
        dryRun: isDryRun,
        status: "SUCCESS",
        activityId,
        stagesAdvancedCount: results.length,
        stagesAdvanced: results,
        completion: closeRes,
        finalProgress: accumulatedSimulatedProgress,
        message: `Se avanzaron dinámicamente ${results.length} etapas, se distribuyó el 100% del progreso y se completó formalmente la actividad ${activityId}.`,
      };
    }

    return {
      dryRun: isDryRun,
      status: "SUCCESS",
      activityId,
      stagesAdvancedCount: results.length,
      stagesAdvanced: results,
      finalProgress: accumulatedSimulatedProgress,
      message: `Se avanzaron dinámicamente ${results.length} etapas para la actividad ${activityId} (progreso acumulado: ${accumulatedSimulatedProgress}%).`,
    };
  }

  /**
   * Consulta las observaciones/notas registradas en una actividad.
   */
  public async getObservations(activityId: number): Promise<any[]> {
    await authManager.getValidToken();
    try {
      const response = await apiClient.get(
        `/api/v1/activities/${activityId}/Observations`,
      );
      return response.data || [];
    } catch (error: any) {
      logger.error(
        `Error al consultar observaciones de actividad ${activityId}:`,
        error.message,
      );
      return [];
    }
  }

  /**
   * Agrega una observación o nota de cualquier tipo (General, Blocker, Agreement, Risk, etc.).
   */
  public async addObservation(
    activityId: number,
    type: string,
    content: string,
    collaboratorId?: number,
    dryRun?: boolean,
    createdBy?: string,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const effectiveCollaboratorId =
      collaboratorId || authManager.getResponsibleId();
    const effectiveCreatedBy =
      createdBy || authManager.getResponsibleName() || "Usuario Institucional";

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de adición de observación '${type}' para actividad ${activityId}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `POST /api/v1/activities/${activityId}/Observations`,
        activityId,
        type,
        content,
        collaboratorId: effectiveCollaboratorId,
        createdBy: effectiveCreatedBy,
        message: `Simulación exitosa: Observación tipo '${type}' preparada con autor '${effectiveCreatedBy}'. No se modificó la base de datos (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    logger.info(
      `[PRODUCCIÓN REAL] Agregando observación tipo '${type}' a actividad ${activityId} (autor: ${effectiveCreatedBy})...`,
    );
    const response = await apiClient.post(
      `/api/v1/activities/${activityId}/Observations`,
      {
        activityId,
        type,
        content,
        collaboratorId: effectiveCollaboratorId,
        createdBy: effectiveCreatedBy,
      },
    );
    return response.data;
  }

  /**
   * Asocia un colaborador formal a una etapa de proceso específica de una actividad.
   */
  public async addStageCollaborator(
    progressId: number,
    responsibleId?: number,
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
    const effectiveResponsibleId =
      responsibleId || authManager.getResponsibleId();

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de adición de colaborador ${effectiveResponsibleId} a etapa ${progressId}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `POST /api/v1/process-stages/progress/${progressId}/collaborators`,
        progressId,
        responsibleId: effectiveResponsibleId,
        message: `Simulación exitosa: Colaborador ${effectiveResponsibleId} asignado a etapa ${progressId}. Base de datos intacta.`,
      };
    }

    await authManager.getValidToken();
    logger.info(
      `[PRODUCCIÓN REAL] Agregando colaborador ${effectiveResponsibleId} a etapa progressId ${progressId}...`,
    );
    const response = await apiClient.post(
      `/api/v1/process-stages/progress/${progressId}/collaborators`,
      {
        responsibleId: effectiveResponsibleId,
      },
    );
    return response.data;
  }

  /**
   * Remueve a un colaborador formal de una etapa de proceso.
   */
  public async removeStageCollaborator(
    progressId: number,
    collaboratorId: number,
    dryRun?: boolean,
  ): Promise<any> {
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de remoción de colaborador ${collaboratorId} de etapa ${progressId}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `DELETE /api/v1/process-stages/progress/${progressId}/collaborators/${collaboratorId}`,
        progressId,
        collaboratorId,
        message: `Simulación exitosa: Colaborador ${collaboratorId} removido de etapa ${progressId}. Base de datos intacta.`,
      };
    }

    await authManager.getValidToken();
    logger.info(
      `[PRODUCCIÓN REAL] Removiendo colaborador ${collaboratorId} de etapa progressId ${progressId}...`,
    );
    const response = await apiClient.delete(
      `/api/v1/process-stages/progress/${progressId}/collaborators/${collaboratorId}`,
    );
    return (
      response.data || {
        success: true,
        message: `Colaborador ${collaboratorId} removido de etapa ${progressId}.`,
      }
    );
  }

  /**
   * Elimina permanentemente una actividad por su ID numérico o clave.
   */
  public async deleteActivity(
    idOrKey: number | string,
    dryRun?: boolean,
  ): Promise<any> {
    const id = await this.resolveNumericActivityId(idOrKey);
    const isDryRun = dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;

    if (isDryRun) {
      logger.warn(
        `[DRY-RUN INTERCEPTOR] Simulación de eliminación de actividad ${id}.`,
      );
      return {
        dryRun: true,
        status: "SIMULATION_SUCCESS",
        targetEndpoint: `DELETE /api/v1/Activities/${id}`,
        activityId: id,
        message: `Simulación de eliminación completada para actividad ${id}. No se realizaron cambios en producción (Modo Dry-Run).`,
      };
    }

    await authManager.getValidToken();
    logger.warn(
      `[PRODUCCIÓN REAL] Ejecutando DELETE /api/v1/Activities/${id}...`,
    );
    const response = await apiClient.delete(`/api/v1/Activities/${id}`);
    this.invalidateActivitiesCache();
    return {
      deleted: true,
      activityId: id,
      targetEndpoint: `DELETE /api/v1/Activities/${id}`,
      data: response.data,
      message: `Actividad ${id} eliminada permanentemente de la base de datos productiva.`,
    };
  }
}

export const activityService = new ActivityService();
