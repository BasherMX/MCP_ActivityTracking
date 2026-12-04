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

export const GetProcessStagesSchema = z.object({
  productId: z.number().int().optional().describe("ID de producto para consultar las etapas de proceso configuradas."),
  activityId: z
    .union([z.number().int(), z.string()])
    .optional()
    .describe("ID o clave de actividad para consultar su historial de ciclos y etapas de proceso."),
});

export const AdvanceProcessStageSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad (ej. 9758 o 'CI095')."),
  stageId: z
    .number()
    .int()
    .optional()
    .describe("ID de la etapa del proceso. Si la etapa ya existe en el ciclo actual (y forceNewCycle es false), se reutiliza sin abrir nuevo ciclo."),
  assignedToId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable asignado a la etapa (omita para usar el usuario autenticado en sesión)."),
  assignedToName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable de la etapa (resuelto automáticamente sin pedir ID)."),
  advanceAll: z
    .boolean()
    .default(false)
    .describe("Si es true, avanza secuencialmente TODAS las etapas pendientes del ciclo actual."),
  forceNewCycle: z
    .boolean()
    .default(false)
    .describe("Si es true, fuerza la apertura de un nuevo ciclo aunque la etapa ya exista en el ciclo actual. Por defecto false para permitir múltiples mini-actividades en el mismo ciclo."),
  notes: z.string().optional().describe("Notas o comentarios de avance de etapa."),
  workDate: z
    .string()
    .optional()
    .describe("Fecha del trabajo en formato YYYY-MM-DD o ISO 8601 (por defecto hoy en America/Mexico_City)."),
  progressDelta: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Porcentaje de avance a registrar en una sola entrada (0-100). La suma total de mini-actividades en la actividad debe dar 100%."),
  hoursWorked: z
    .number()
    .positive()
    .optional()
    .describe("Horas trabajadas para entrada única en la etapa (opcional si usa workEntries)."),
  workEntries: z
    .array(WorkEntryItemSchema)
    .optional()
    .describe("Lista de múltiples mini-actividades (StageWorkEntries) para registrar en esta etapa dentro del mismo ciclo, con soporte de colaborador independiente por cada mini-actividad."),
  autoDistributeProgress: z
    .boolean()
    .default(false)
    .describe("Si es true (o con completeOnFinish), reparte automáticamente el porcentaje restante hasta completar el 100%."),
  completeOnFinish: z
    .boolean()
    .default(false)
    .describe("Si es true y advanceAll es true, cierra formalmente la actividad tras completar el 100%."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const GetCurrentProcessStageSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad para consultar su etapa activa en curso (ej. 9758 o 'CI095')."),
});

export const LogWorkHoursSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .optional()
    .describe("ID o clave de la actividad asociada."),
  stageProgressId: z
    .number()
    .int()
    .optional()
    .describe("ID del progreso de etapa (opcional; si se omite se resuelve automáticamente de la etapa activa/última del ciclo vigente)."),
  hoursWorked: z
    .number()
    .positive()
    .optional()
    .describe("Cantidad de horas de la entrada única (obligatorio salvo que se envíe workEntries)."),
  workDate: z
    .string()
    .optional()
    .describe("Fecha en la que se laboró (YYYY-MM-DD o ISO 8601). Si se omite, usa la fecha real actual en America/Mexico_City."),
  notes: z.string().optional().describe("Detalle de la mini-actividad o commits correspondientes a estas horas."),
  progressDelta: z
    .number()
    .min(-100)
    .max(100)
    .optional()
    .describe("Avance porcentual que aporta esta mini-actividad (por defecto 0). La suma total de la actividad debe llegar al 100%."),
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable (omita para usar el usuario autenticado en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable/colaborador (resuelto automáticamente sin pedir ID)."),
  workEntries: z
    .array(WorkEntryItemSchema)
    .optional()
    .describe("Múltiples mini-actividades (StageWorkEntries) a registrar en la etapa del ciclo actual, con soporte de colaborador distinto por cada entrada."),
  autoDistributeProgress: z
    .boolean()
    .default(false)
    .describe("Si es true y usa workEntries sin progressDelta explícito, distribuye el porcentaje restante hasta alcanzar el 100%."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const AddStageCollaboratorSchema = z.object({
  progressId: z.number().int().describe("ID del progreso de etapa (stageProgressId)."),
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del colaborador a asignar (omita para usar usuario autenticado en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del colaborador a asignar a la etapa (resuelto automáticamente sin pedir ID)."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const RemoveStageCollaboratorSchema = z.object({
  progressId: z.number().int().describe("ID del progreso de etapa (stageProgressId)."),
  collaboratorId: z.number().int().optional().describe("ID del colaborador a remover (opcional si pasa collaboratorName)."),
  collaboratorName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del colaborador a remover (resuelto automáticamente)."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UploadEvidenceFileSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico de la actividad (ej. 9758) o clave de actividad (ej. 'CI095')."),
  fileName: z.string().optional().describe("Nombre del archivo de evidencia (ej. 'CI095.md', 'evidencia.pdf', 'captura.png')."),
  content: z.string().optional().describe("Contenido en texto plano o markdown del archivo."),
  fileContent: z.string().optional().describe("Alias de 'content'."),
  fileContentBase64: z.string().optional().describe("Contenido en Base64 para archivos binarios (PDF, imágenes, zip) o clientes en contenedor/remotos."),
  filePath: z.string().optional().describe("Ruta local al archivo (solo si el servidor MCP corre en el mismo host con acceso a esa ruta)."),
  description: z.string().optional().describe("Descripción breve o justificación de la evidencia."),
  mimeType: z.string().optional().describe("Tipo MIME opcional (ej. 'application/pdf', 'image/png')."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const AttachEvidenceUrlSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico de la actividad (ej. 9758) o clave de actividad (ej. 'CI095')."),
  url: z.string().url().describe("URL válida de evidencia (Merge Request GitLab, commit, docs)."),
  description: z.string().optional().describe("Descripción del enlace."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const ListActivityEvidenceSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad (ej. 9758 o 'CI095')."),
});

export const DeleteActivityEvidenceSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad (ej. 9758 o 'CI095')."),
  evidenceId: z.number().int().describe("ID numérico de la evidencia a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const stagesTools: ToolDefinition[] = [
  {
    name: "track_get_process_stages",
    description: "Consulta las etapas de proceso configuradas para un producto o el historial completo de ciclos y etapas de una actividad.",
    schema: GetProcessStagesSchema,
    handler: async (args: unknown) => {
      const parsed = GetProcessStagesSchema.parse(args || {});
      if (parsed.productId) {
        return await activityService.getProcessStagesByProduct(parsed.productId);
      }
      if (parsed.activityId) {
        const numericId = await activityService.resolveNumericActivityId(parsed.activityId);
        return await activityService.getProcessStageHistory(numericId);
      }
      throw new Error("Debe proporcionar productId o activityId para consultar las etapas.");
    },
  },
  {
    name: "track_advance_process_stage",
    description: "Gestiona el flujo Ciclo -> Etapas -> Mini-actividades (StageWorkEntries). Si la etapa ya existe en el ciclo actual (y forceNewCycle es false), reutiliza su stageProgressId sin abrir un nuevo ciclo, permitiendo registrar una o múltiples mini-actividades (workEntries) y asignar automáticamente colaboradores distintos por mini-actividad. El total de progressDelta en la actividad debe sumar 100%. Valida fechas (default hoy MX), horas y suma<=100% ANTES de modificar datos. Acepta assignedToName/'yo' y responsibleName/'yo' sin pedir IDs. Ejecución real por defecto.",
    schema: AdvanceProcessStageSchema,
    handler: async (args: unknown) => {
      const parsed = AdvanceProcessStageSchema.parse(args || {});
      const numericId = await activityService.resolveNumericActivityId(parsed.activityId);

      // VALIDACIÓN COMPLETA ANTES DE MUTAR ETAPAS (Fix #2 y #3)
      const resolvedAssigned = await resolveResponsibleId({
        id: parsed.assignedToId,
        name: parsed.assignedToName,
        allowDefaultToSession: true,
      });

      if (parsed.workDate !== undefined) {
        resolveEffectiveWorkDate(parsed.workDate);
      }

      let preparedWorkEntries: Array<{
        notes?: string;
        hoursWorked: number;
        progressDelta?: number;
        workDate?: string;
        responsibleId: number;
      }> | undefined;

      if (parsed.workEntries && parsed.workEntries.length > 0) {
        preparedWorkEntries = await Promise.all(
          parsed.workEntries.map(async (entry, idx) => {
            if (!entry.hoursWorked || entry.hoursWorked <= 0) {
              throw new Error(`La mini-actividad #${idx + 1} debe tener hoursWorked > 0.`);
            }
            if (entry.workDate !== undefined) {
              resolveEffectiveWorkDate(entry.workDate);
            }
            const entryResp =
              entry.responsibleId || entry.responsibleName
                ? await resolveResponsibleId({
                    id: entry.responsibleId,
                    name: entry.responsibleName,
                    allowDefaultToSession: false,
                  })
                : resolvedAssigned;
            return {
              notes: entry.notes || parsed.notes,
              hoursWorked: entry.hoursWorked,
              progressDelta: entry.progressDelta,
              workDate: entry.workDate || parsed.workDate,
              responsibleId: entryResp.id,
            };
          }),
        );
      }

      if (parsed.advanceAll) {
        return await activityService.advanceAllProcessStages(
          numericId,
          resolvedAssigned.id,
          parsed.notes,
          parsed.dryRun,
          undefined,
          parsed.completeOnFinish,
          parsed.autoDistributeProgress,
          parsed.hoursWorked,
        );
      }

      if (!parsed.stageId) {
        throw new Error(
          "Debe especificar stageId o pasar advanceAll: true para avanzar automáticamente todas las etapas.",
        );
      }

      const advanceResult = await activityService.advanceProcessStage(
        numericId,
        parsed.stageId,
        resolvedAssigned.id,
        parsed.notes,
        parsed.dryRun,
        parsed.forceNewCycle,
      );

      let logResult: any = null;
      if (preparedWorkEntries && preparedWorkEntries.length > 0) {
        const existingCollaboratorIds = Array.isArray(advanceResult?.collaborators)
          ? advanceResult.collaborators.map((c: any) => c.responsibleId).filter(Boolean)
          : [];
        logResult = await activityService.registerStageWorkEntries({
          activityId: numericId,
          stageProgressId: advanceResult?.id,
          stageAssignedToId: advanceResult?.assignedToId || resolvedAssigned.id,
          existingCollaboratorIds,
          entries: preparedWorkEntries,
          autoDistributeProgress: parsed.autoDistributeProgress,
          dryRun: parsed.dryRun,
        });
      } else if (
        parsed.progressDelta !== undefined ||
        parsed.hoursWorked !== undefined ||
        parsed.workDate !== undefined
      ) {
        const stageProgressId = advanceResult?.id;
        logResult = await timesheetService.logWorkHours(
          {
            activityId: numericId,
            stageProgressId: parsed.dryRun && !stageProgressId ? undefined : stageProgressId,
            hoursWorked: parsed.hoursWorked || 1.0,
            workDate: parsed.workDate,
            notes: parsed.notes || "Avance de etapa y registro de progreso",
            progressDelta: parsed.progressDelta ?? 0,
            responsibleId: resolvedAssigned.id,
          },
          parsed.dryRun,
        );
      }

      return {
        ...advanceResult,
        timeAndProgressLog: logResult,
      };
    },
  },
  {
    name: "track_get_current_process_stage",
    description: "Consulta la etapa del proceso actualmente activa de una actividad (stageProgressId, stageId, nombre, orden, ciclo, responsable y horas). Operación 100% LECTURA.",
    schema: GetCurrentProcessStageSchema,
    handler: async (args: unknown) => {
      const parsed = GetCurrentProcessStageSchema.parse(args || {});
      return await activityService.getCurrentProcessStage(parsed.activityId);
    },
  },
  {
    name: "track_log_work_hours",
    description: "Registra una o múltiples mini-actividades (StageWorkEntries) de horas y avance porcentual en la etapa del ciclo vigente de una actividad. Si se omite stageProgressId, lo resuelve automáticamente desde el historial de etapas del ciclo actual. Si se omite workDate, usa la fecha real actual (America/Mexico_City) y advierte si es retroactivo. progressDelta es opcional (default 0) y la suma total de la actividad debe dar 100%. Acepta responsibleName/'yo' sin pedir IDs. Ejecución real por defecto.",
    schema: LogWorkHoursSchema,
    handler: async (args: unknown) => {
      const parsed = LogWorkHoursSchema.parse(args || {});
      const numericId = parsed.activityId
        ? await activityService.resolveNumericActivityId(parsed.activityId)
        : undefined;

      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });

      if (parsed.workEntries && parsed.workEntries.length > 0) {
        if (!numericId) {
          throw new Error("Debe proporcionar activityId cuando registra workEntries.");
        }
        const prepared = await Promise.all(
          parsed.workEntries.map(async (entry) => {
            const entryResp =
              entry.responsibleId || entry.responsibleName
                ? await resolveResponsibleId({
                    id: entry.responsibleId,
                    name: entry.responsibleName,
                    allowDefaultToSession: true,
                  })
                : resolvedResp;
            return {
              notes: entry.notes || parsed.notes,
              hoursWorked: entry.hoursWorked,
              progressDelta: entry.progressDelta,
              workDate: entry.workDate || parsed.workDate,
              responsibleId: entryResp.id,
            };
          }),
        );
        return await activityService.registerStageWorkEntries({
          activityId: numericId,
          stageProgressId: parsed.stageProgressId,
          entries: prepared,
          autoDistributeProgress: parsed.autoDistributeProgress,
          dryRun: parsed.dryRun,
        });
      }

      if (!parsed.hoursWorked) {
        throw new Error("Debe proporcionar hoursWorked o una lista workEntries.");
      }

      return await timesheetService.logWorkHours(
        {
          activityId: numericId,
          stageProgressId: parsed.stageProgressId,
          hoursWorked: parsed.hoursWorked,
          workDate: parsed.workDate,
          notes: parsed.notes,
          progressDelta: parsed.progressDelta ?? 0,
          responsibleId: resolvedResp.id,
        },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_add_stage_collaborator",
    description: "Asigna un colaborador formal a una etapa de proceso (stageProgressId). Acepta responsibleName o 'yo' sin pedir IDs. Ejecución real por defecto.",
    schema: AddStageCollaboratorSchema,
    handler: async (args: unknown) => {
      const parsed = AddStageCollaboratorSchema.parse(args || {});
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });
      return await activityService.addStageCollaborator(
        parsed.progressId,
        resolvedResp.id,
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_remove_stage_collaborator",
    description: "Remueve un colaborador de una etapa de proceso. Acepta collaboratorName o 'yo' además de collaboratorId. Ejecución real por defecto.",
    schema: RemoveStageCollaboratorSchema,
    handler: async (args: unknown) => {
      const parsed = RemoveStageCollaboratorSchema.parse(args || {});
      const resolvedCollab = await resolveResponsibleId({
        id: parsed.collaboratorId,
        name: parsed.collaboratorName,
        allowDefaultToSession: false,
      });
      return await activityService.removeStageCollaborator(
        parsed.progressId,
        resolvedCollab.id,
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_upload_evidence_file",
    description: "Adjunta un archivo de evidencia a una actividad. IMPORTANTE: si el servidor MCP corre en un contenedor o entorno remoto sin acceso al disco local del usuario, envíe el contenido en 'fileContentBase64' (para PDFs, imágenes o binarios) o 'content' (para texto/markdown) junto con 'fileName'. Ejecución real por defecto.",
    schema: UploadEvidenceFileSchema,
    handler: async (args: unknown) => {
      const parsed = UploadEvidenceFileSchema.parse(args || {});
      if (parsed.filePath) {
        assertLocalFileAccessAllowed("filePath");
      }
      return await evidenceService.uploadEvidenceFile(
        parsed.activityId,
        {
          filePath: parsed.filePath,
          fileName: parsed.fileName,
          content: parsed.content,
          fileContent: parsed.fileContent,
          fileContentBase64: parsed.fileContentBase64,
          description: parsed.description,
          mimeType: parsed.mimeType,
        },
        parsed.description,
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_attach_evidence_url",
    description: "Adjunta una URL de evidencia a una actividad. Ejecución real por defecto.",
    schema: AttachEvidenceUrlSchema,
    handler: async (args: unknown) => {
      const parsed = AttachEvidenceUrlSchema.parse(args || {});
      return await evidenceService.attachEvidenceUrl(
        parsed.activityId,
        parsed.url,
        parsed.description,
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_list_activity_evidence",
    description: "Lista todas las evidencias (archivos y URLs) adjuntas a una actividad por su ID o clave. Operación 100% LECTURA.",
    schema: ListActivityEvidenceSchema,
    handler: async (args: unknown) => {
      const parsed = ListActivityEvidenceSchema.parse(args || {});
      return await evidenceService.listActivityEvidence(parsed.activityId);
    },
  },
  {
    name: "track_delete_activity_evidence",
    description: "Elimina una evidencia específica de una actividad por activityId y evidenceId. Ejecución real por defecto (use dryRun: true para simular).",
    schema: DeleteActivityEvidenceSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteActivityEvidenceSchema.parse(args || {});
      return await evidenceService.deleteActivityEvidence(
        parsed.activityId,
        parsed.evidenceId,
        parsed.dryRun,
      );
    },
  }
];
