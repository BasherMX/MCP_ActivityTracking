import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { sprintService } from "../../services/sprint-service.js";
import { activityService } from "../../services/activity-service.js";
import { timesheetService } from "../../services/timesheet-service.js";
import { meetingService } from "../../services/meeting-service.js";
import { catalogService } from "../../services/catalog-service.js";
import { evidenceService } from "../../services/evidence-service.js";
import { incidenceService } from "../../services/incidence-service.js";
import { appIssueService } from "../../services/app-issue-service.js";
import { reportService } from "../../services/report-service.js";
import { workItemObservationService } from "../../services/work-item-observation-service.js";
import { gitlabService } from "../../services/gitlab-service.js";
import { deliverableService } from "../../services/deliverable-service.js";
import { performanceService } from "../../services/performance-service.js";
import { auditService } from "../../services/audit-service.js";
import { serviceCatalogAdminService } from "../../services/service-catalog-admin-service.js";
import { sspticService } from "../../services/ssptic-service.js";
import { projectProcessService } from "../../services/project-process-service.js";
import {
  PRODUCT_PROCESS_TEMPLATE_MD,
  GUIDED_WIZARD_STEPS,
  parseAndValidateProductMarkdown,
} from "../../utils/product-template.js";
import { authManager } from "../../services/auth-manager.js";
import {
  inferActivityMetadata,
  formatStandardizedTitle,
  cleanEmailOrTicketText,
} from "../../utils/nlp-resolver.js";
import {
  getCurrentMexicoDate,
  getCurrentMexicoDateTimeIso,
  resolveEffectiveWorkDate,
} from "../../utils/date-utils.js";
import {
  resolveResponsibleId,
  resolveAttendeeIds,
} from "../../utils/person-resolver.js";
import { env } from "../../config/env.js";
import { getCurrentSession } from "../../services/session-context.js";
import { ToolDefinition } from "../types.js";
import {
  DRY_RUN_DESC,
  WorkEntryItemSchema,
  resolveEffectiveDryRun,
  assertLocalFileAccessAllowed,
  resolveScreenshotAttachment,
  resolveProjectIdOptional,
} from "../helpers.js";

export const GetMyActivitiesSchema = z.object({
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID numérico del responsable (omita para usar el usuario autenticado en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre, apellido o 'yo' del responsable (ej. 'yo', 'Adrian', 'Mariana'). Se resuelve dinámicamente sin pedir ID."),
  status: z
    .string()
    .default("InProgress")
    .describe("Filtro de estado de la actividad (InProgress, Pending, Completed, All)."),
  projectId: z
    .number()
    .int()
    .optional()
    .describe("Filtro opcional por ID de proyecto."),
  projectName: z
    .string()
    .optional()
    .describe("Filtro opcional por nombre o prefijo de proyecto."),
});

export const SearchActivitiesSchema = z.object({
  query: z
    .string()
    .optional()
    .describe("Texto de búsqueda, clave de actividad (ej. 'G114', 'CI095') o palabras clave de la descripción/notas/proyecto."),
  responsibleName: z
    .string()
    .optional()
    .describe("Filtro opcional por nombre o apellido del responsable (ej. 'Roberto Carlos', 'Adrian')."),
  status: z
    .string()
    .default("All")
    .describe("Filtro de estado (InProgress, Pending, Completed, All)."),
  limit: z
    .number()
    .int()
    .default(20)
    .describe("Límite máximo de resultados."),
});

export const GetActivityDetailSchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico único (ej. 9758) o clave alfanumérica de la actividad (ej. 'CI095') a consultar."),
});

export const CreateActivitySchema = z.object({
  description: z
    .string()
    .min(3)
    .describe("Descripción de la actividad siguiendo el formato [Verbo en infinitivo] + [objeto específico] + para + [propósito o resultado esperado]."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre, apellidos o 'yo' del responsable (ej. 'yo', 'Adrian Garcia'). Se resuelve dinámicamente; si se omite usa el usuario autenticado en sesión."),
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID numérico del responsable. Omita si especifica responsibleName o usa el usuario autenticado en sesión."),
  projectId: z
    .number()
    .int()
    .optional()
    .describe("ID numérico de proyecto. Si se omite, se resuelve DINÁMICAMENTE desde la lista activa de la API."),
  projectName: z
    .string()
    .optional()
    .describe("Nombre o prefijo del proyecto para resolverlo dinámicamente (ej. 'Comunidad Informática', 'CI')."),
  serviceId: z
    .number()
    .int()
    .optional()
    .describe("ID numérico de servicio. Si se omite, se resuelve DINÁMICAMENTE desde los servicios activos de la API."),
  type: z
    .string()
    .optional()
    .describe("Tipo de actividad (Development, Maintenance, Planning, Support, Operational, Desing, Analysis, Review, Training)."),
  priority: z
    .string()
    .default("Medium")
    .describe("Prioridad de la actividad (Low, Medium, High)."),
  status: z
    .string()
    .optional()
    .describe("LEGACY/INFORMATIVO: En backend v3.11+, el estado nace siempre como Pending y pasa automáticamente a InProgress al avanzar etapas o a Completed al concluir."),
  autoComplete: z
    .boolean()
    .default(false)
    .describe("Si es true, avanza etapas y marca automáticamente la actividad como Completed al 100%."),
  autoAdvanceStages: z
    .boolean()
    .default(false)
    .describe("Si es true, avanza dinámicamente TODAS las etapas del proceso del producto en una sola ejecución."),
  estimatedHours: z
    .number()
    .positive()
    .optional()
    .describe("Horas estimadas o invertidas (ej. 2.5, 4)."),
  productId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("ID de producto o entregable. Obligatorio para registrar la actividad en producción y habilitar el seguimiento por etapas."),
  estimatedStartDate: z
    .string()
    .optional()
    .describe("Fecha estimada de inicio en formato ISO o YYYY-MM-DD (si se omite, usa la fecha real actual en America/Mexico_City)."),
  estimatedDeliveryDate: z.string().optional().describe("Fecha estimada de entrega en formato ISO o YYYY-MM-DD."),
  notes: z.string().optional().describe("Notas o acuerdos adicionales."),
  support: z.string().optional().describe("Ticket o referencia de soporte."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UpdateActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico único (ej. 9758) o clave de actividad (ej. 'CI095') a actualizar."),
  description: z.string().optional().describe("Nueva descripción o título de la actividad."),
  status: z
    .string()
    .optional()
    .describe("LEGACY: El estado ya no se edita vía update; use track_close_activity, track_cancel_activity, track_reopen_activity o track_advance_process_stage."),
  progressPercentage: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("LEGACY: El progreso se calcula automáticamente sumando progressDelta en mini-actividades de etapa."),
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable asignado a la actividad."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre, apellidos o 'yo' del responsable. Se resuelve dinámicamente sin pedir ID."),
  projectId: z.number().int().optional().describe("ID numérico de proyecto."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto."),
  serviceId: z.number().int().optional().describe("ID numérico de servicio."),
  type: z.string().optional().describe("Tipo de actividad (Development, Maintenance, Planning, Support, etc.)."),
  priority: z.string().optional().describe("Prioridad de la actividad (Low, Medium, High)."),
  estimatedHours: z.number().positive().optional().describe("Horas estimadas de la actividad."),
  actualStartDate: z.string().optional().describe("Fecha de inicio real en formato ISO o YYYY-MM-DD."),
  estimatedStartDate: z.string().optional().describe("Fecha de inicio estimada en formato ISO o YYYY-MM-DD."),
  estimatedDeliveryDate: z.string().optional().describe("Fecha de entrega estimada en formato ISO o YYYY-MM-DD."),
  actualCompletionDate: z.string().optional().describe("Fecha de entrega/cierre real en formato ISO o YYYY-MM-DD."),
  productId: z.number().int().positive().optional().describe("ID de producto o entregable para seguimiento por etapas."),
  productApplicable: z.boolean().optional().describe("Indica que la actividad utiliza seguimiento por producto y etapas."),
  notes: z.string().optional().describe("Bitácora o notas adicionales."),
  support: z.string().optional().describe("Ticket o referencia de soporte."),
  autoComplete: z
    .boolean()
    .default(false)
    .describe("Si es true, tras actualizar (y avanzar etapas si aplica) invoca el cierre formal de la actividad."),
  autoAdvanceStages: z
    .boolean()
    .default(false)
    .describe("Si es true, avanza dinámicamente todas las etapas pendientes del producto."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico (ej. 9758) o clave de la actividad (ej. 'CI095') a eliminar permanentemente."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const CloseActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad que se concluye (ej. 9758 o 'CI095')."),
  notes: z.string().optional().describe("Resumen de cierre o notas de entregables de la actividad."),
  actualCompletionDate: z
    .string()
    .optional()
    .describe("Fecha real de finalización en formato ISO 8601 o YYYY-MM-DD (por defecto momento actual en America/Mexico_City)."),
  force: z
    .boolean()
    .default(false)
    .describe("Fuerza el cierre incluso si el progreso acumulado es menor al 100% (NO recomendado). Por defecto false."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const CancelActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad a cancelar (ej. 9758 o 'CI095')."),
  reason: z.string().optional().describe("Motivo opcional o justificación de la cancelación de la actividad."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const ReopenActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad a reabrir (ej. 9758 o 'CI095')."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const GetObservationsSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad (ej. 9758 o 'CI095')."),
});

export const AddObservationSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad (ej. 9758 o 'CI095')."),
  type: z
    .string()
    .default("General")
    .describe("Tipo de observación (General, Blocker, Agreement, Risk, Resolución, etc.)."),
  content: z.string().min(1).describe("Contenido o texto de la observación/nota."),
  collaboratorId: z
    .number()
    .int()
    .optional()
    .describe("ID del colaborador autor (omita para usar el usuario autenticado en sesión)."),
  collaboratorName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del colaborador autor (resuelto automáticamente sin pedir ID)."),
  createdBy: z.string().optional().describe("Nombre o usuario autor de la nota."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const AuditActivityDescriptionsSchema = z.object({
  responsibleIds: z
    .array(z.number().int())
    .optional()
    .describe("IDs de responsables a auditar (por defecto [1, 2, 3, 4, 5, 6, 7, 8, 31])."),
  year: z.number().int().optional().describe("Año a evaluar (por defecto año actual en America/Mexico_City)."),
  month: z.number().int().min(1).max(12).optional().describe("Mes a evaluar (1-12, por defecto mes actual en America/Mexico_City)."),
});

export const activitiesTools: ToolDefinition[] = [
  {
    name: "track_get_my_activities",
    description: "Consulta las actividades asignadas al responsable o usuario autenticado en sesión, incluyendo aquellas donde participa como colaborador de etapa (etiquetando roleInActivity: 'responsible' vs 'collaborator'). Acepta responsibleName o 'yo' sin pedir IDs. Operación 100% de LECTURA.",
    schema: GetMyActivitiesSchema,
    handler: async (args: unknown) => {
      const parsed = GetMyActivitiesSchema.parse(args || {});
      const targetProjectId = await resolveProjectIdOptional(
        parsed.projectId,
        parsed.projectName,
      );
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });

      const activities = await activityService.getMyActivities(
        resolvedResp.id,
        parsed.status,
        targetProjectId,
      );

      return {
        serverCurrentDate: getCurrentMexicoDate(),
        timeZone: "America/Mexico_City",
        responsibleId: resolvedResp.id,
        responsibleName: resolvedResp.name,
        count: activities.length,
        activities,
      };
    },
  },
  {
    name: "track_search_activities",
    description: "Buscador global de actividades en todo el sistema por clave (ej. 'G114', 'CI095'), descripción, proyecto o responsable. Operación 100% LECTURA.",
    schema: SearchActivitiesSchema,
    handler: async (args: unknown) => {
      const parsed = SearchActivitiesSchema.parse(args || {});
      return await activityService.searchActivities(
        parsed.query,
        parsed.responsibleName,
        parsed.status,
        parsed.limit,
      );
    },
  },
  {
    name: "track_get_activity_detail",
    description: "Obtiene el detalle completo de una actividad por su ID numérico o clave alfanumérica (ej. 9758, 'CI095', 'G114'). Operación 100% de LECTURA.",
    schema: GetActivityDetailSchema,
    handler: async (args: unknown) => {
      const parsed = GetActivityDetailSchema.parse(args || {});
      return await activityService.getActivityDetail(parsed.id);
    },
  },
  {
    name: "track_create_activity",
    description: "Registra una nueva actividad asignada por defecto al usuario autenticado en sesión (o al indicado en responsibleName/'yo'/responsibleId). Si se omite estimatedStartDate, usa la fecha real actual (America/Mexico_City). Preserva íntegramente el texto de descripción sin borrar nombres de proyecto intermedios. Para 'Diseño' usa 'Desing'. Ejecución real por defecto (use dryRun: true solo para propuestas/pruebas).",
    schema: CreateActivitySchema,
    handler: async (args: unknown) => {
      const parsed = CreateActivitySchema.parse(args || {});

      const [liveProjects, liveServices, liveResponsibles] = await Promise.all([
        catalogService.getProjects(),
        catalogService.getServices(),
        catalogService.getResponsibles(),
      ]);

      const inferred = inferActivityMetadata(
        parsed.description,
        liveProjects,
        liveServices,
        liveResponsibles,
      );

      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        inferred.projectId;

      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });

      const cleanedDescription = cleanEmailOrTicketText(parsed.description);
      const standardizedTitle = formatStandardizedTitle(
        cleanedDescription,
        inferred.projectName,
      );

      const isCompleted = parsed.status === "Completed" || parsed.autoComplete;
      const nowIso = getCurrentMexicoDateTimeIso();

      const payload: any = {
        description: standardizedTitle,
        projectId: targetProjectId,
        serviceId: parsed.serviceId || inferred.serviceId,
        type: parsed.type || inferred.type,
        priority: parsed.priority || inferred.priority,
        estimatedHours: parsed.estimatedHours || inferred.estimatedHours || 2.0,
        estimatedStartDate: parsed.estimatedStartDate || nowIso,
        estimatedDeliveryDate: parsed.estimatedDeliveryDate,
        actualStartDate: isCompleted ? nowIso : undefined,
        actualCompletionDate: isCompleted ? nowIso : undefined,
        productApplicable: parsed.productId !== undefined,
        productId: parsed.productId,
        notes: parsed.notes,
        support: parsed.support,
        responsibleId: resolvedResp.id,
      };

      const creationResult = await activityService.createActivity(payload, parsed.dryRun);

      if ((parsed.autoAdvanceStages || parsed.autoComplete) && creationResult) {
        const actId = creationResult.id || creationResult.simulatedActivityId;
        if (actId) {
          const stageAdvanceResult = await activityService.advanceAllProcessStages(
            actId,
            resolvedResp.id,
            "Avance automático de etapas al crear/completar actividad",
            parsed.dryRun,
            parsed.productId,
            parsed.autoComplete,
          );
          return {
            ...creationResult,
            stageAdvancement: stageAdvanceResult,
            message: `${creationResult.message || ""} Etapas de proceso avanzadas ${parsed.autoComplete ? "y actividad completada " : ""}automáticamente.`,
          };
        }
      }

      return creationResult;
    },
  },
  {
    name: "track_update_activity",
    description: "Actualiza campos de una actividad preservando el resto. Acepta responsibleName o 'yo' sin pedir IDs. Si autoComplete es true (en modo real), tras actualizar invoca automáticamente el cierre formal de la actividad. Ejecución real por defecto.",
    schema: UpdateActivitySchema,
    handler: async (args: unknown) => {
      const parsed = UpdateActivitySchema.parse(args || {});
      const targetProjectId = await resolveProjectIdOptional(
        parsed.projectId,
        parsed.projectName,
      );

      let targetResponsibleId = parsed.responsibleId;
      if (!targetResponsibleId && parsed.responsibleName) {
        const resolvedResp = await resolveResponsibleId({
          name: parsed.responsibleName,
          allowDefaultToSession: false,
        });
        targetResponsibleId = resolvedResp.id;
      }

      const isCompleted = parsed.status === "Completed" || parsed.autoComplete;
      const nowIso = getCurrentMexicoDateTimeIso();

      const updateData: any = {
        description: parsed.description,
        responsibleId: targetResponsibleId,
        projectId: targetProjectId,
        serviceId: parsed.serviceId,
        type: parsed.type,
        priority: parsed.priority,
        estimatedHours: parsed.estimatedHours,
        actualStartDate: parsed.actualStartDate || (isCompleted ? nowIso : undefined),
        estimatedStartDate: parsed.estimatedStartDate,
        estimatedDeliveryDate: parsed.estimatedDeliveryDate,
        actualCompletionDate: parsed.actualCompletionDate || (isCompleted ? nowIso : undefined),
        productId: parsed.productId,
        productApplicable: parsed.productApplicable,
        notes: parsed.notes,
        support: parsed.support,
      };

      Object.keys(updateData).forEach((key) => {
        if (updateData[key] === undefined) delete updateData[key];
      });

      const updateResult = await activityService.updateActivity(
        parsed.id,
        updateData,
        parsed.dryRun,
      );

      let stageAdvanceResult: any = null;
      if (parsed.autoAdvanceStages && updateResult) {
        const numericId = await activityService.resolveNumericActivityId(parsed.id);
        stageAdvanceResult = await activityService.advanceAllProcessStages(
          numericId,
          targetResponsibleId || authManager.getResponsibleId(),
          "Avance automático de etapas al actualizar actividad",
          parsed.dryRun,
          parsed.productId,
          parsed.autoComplete,
        );
      }

      let closeResult: any = null;
      if (parsed.autoComplete && !resolveEffectiveDryRun(parsed.dryRun) && !parsed.autoAdvanceStages) {
        closeResult = await activityService.closeActivity(
          parsed.id,
          parsed.notes,
          parsed.actualCompletionDate || nowIso,
          false,
          false,
        );
      }

      return {
        ...updateResult,
        ...(stageAdvanceResult ? { stageAdvancement: stageAdvanceResult } : {}),
        ...(closeResult ? { completion: closeResult } : {}),
      };
    },
  },
  {
    name: "track_delete_activity",
    description: "Elimina permanentemente una actividad por su ID numérico o clave. Ejecución real por defecto (use dryRun: true para simular).",
    schema: DeleteActivitySchema,
    handler: async (args: unknown) => {
      const parsed = DeleteActivitySchema.parse(args || {});
      return await activityService.deleteActivity(parsed.id, parsed.dryRun);
    },
  },
  {
    name: "track_close_activity",
    description: "Concluye y cierra formalmente una actividad (complete). Regla estricta: requiere 100% de avance acumulado (salvo force: true). Usa la fecha real actual (America/Mexico_City) si no se especifica fecha. Ejecución real por defecto.",
    schema: CloseActivitySchema,
    handler: async (args: unknown) => {
      const parsed = CloseActivitySchema.parse(args || {});
      return await activityService.closeActivity(
        parsed.id,
        parsed.notes,
        parsed.actualCompletionDate,
        parsed.dryRun,
        parsed.force,
      );
    },
  },
  {
    name: "track_cancel_activity",
    description: "Cancela una actividad en curso cerrando la etapa activa (estado Cancelled). Ejecución real por defecto.",
    schema: CancelActivitySchema,
    handler: async (args: unknown) => {
      const parsed = CancelActivitySchema.parse(args || {});
      return await activityService.cancelActivity(parsed.id, parsed.reason, parsed.dryRun);
    },
  },
  {
    name: "track_reopen_activity",
    description: "Reabre una actividad previamente completada o cancelada reactivando su última etapa. Ejecución real por defecto.",
    schema: ReopenActivitySchema,
    handler: async (args: unknown) => {
      const parsed = ReopenActivitySchema.parse(args || {});
      return await activityService.reopenActivity(parsed.id, parsed.dryRun);
    },
  },
  {
    name: "track_get_observations",
    description: "Consulta las observaciones y notas registradas en una actividad.",
    schema: GetObservationsSchema,
    handler: async (args: unknown) => {
      const parsed = GetObservationsSchema.parse(args || {});
      const numericId = await activityService.resolveNumericActivityId(parsed.activityId);
      return await activityService.getObservations(numericId);
    },
  },
  {
    name: "track_add_observation",
    description: "Agrega una nota u observación (General, Blocker, Agreement, Risk, Resolución, etc.) a una actividad. Acepta collaboratorName o 'yo' sin pedir IDs. Ejecución real por defecto.",
    schema: AddObservationSchema,
    handler: async (args: unknown) => {
      const parsed = AddObservationSchema.parse(args || {});
      const numericId = await activityService.resolveNumericActivityId(parsed.activityId);
      const resolvedCollab = await resolveResponsibleId({
        id: parsed.collaboratorId,
        name: parsed.collaboratorName,
        allowDefaultToSession: true,
      });
      return await activityService.addObservation(
        numericId,
        parsed.type,
        parsed.content,
        resolvedCollab.id,
        parsed.dryRun,
        parsed.createdBy,
      );
    },
  },
  {
    name: "track_audit_activity_descriptions",
    description: "Auditor de calidad documental con mínimo número de peticiones a la API (máx. 2 llamadas). Evalúa las descripciones de actividades del mes actual (por defecto usuarios ID 1..8 y 31) contra la fórmula '[Verbo en infinitivo] + [objeto específico] + para + [propósito o resultado esperado]', generando el documento Markdown '# Cuadro comparativo de redacción de actividades' con semáforos (✅/🟡/🔴), propuestas de redacción y sección '## Resumen' con conteo verificado. Operación 100% LECTURA.",
    schema: AuditActivityDescriptionsSchema,
    handler: async (args: unknown) => {
      const parsed = AuditActivityDescriptionsSchema.parse(args || {});
      return await auditService.auditActivityDescriptions({
        responsibleIds: parsed.responsibleIds,
        year: parsed.year,
        month: parsed.month,
      });
    },
  }
];
