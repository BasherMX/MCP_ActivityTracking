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

export const GetIncidenciasSchema = z.object({
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable (omita para usar el usuario autenticado en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable a consultar (resuelto automáticamente)."),
  year: z.number().int().optional().describe("Año opcional para filtrar (ej. 2026)."),
  month: z.number().int().optional().describe("Mes opcional para filtrar (1-12)."),
});

export const CreateIncidenciaSchema = z.object({
  type: z.string().default("Asueto").describe("Tipo de incidencia (Asueto, Vacaciones, Permiso, Omisión, Incapacidad)."),
  startDate: z.string().describe("Fecha inicio en formato YYYY-MM-DD o ISO 8601 (ej. '2026-12-04')."),
  endDate: z.string().describe("Fecha fin en formato YYYY-MM-DD o ISO 8601 (ej. '2026-12-04')."),
  hours: z.number().optional().describe("Horas de incidencia si es parcial. Omitir si es día completo."),
  notes: z.string().optional().describe("Notas o motivo de la incidencia."),
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable (omita para usar el usuario autenticado en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable (resuelto automáticamente sin pedir ID)."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteIncidenciaSchema = z.object({
  id: z.number().int().describe("ID numérico de la incidencia a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const GetWorkItemObservationsSchema = z.object({
  workItemId: z.number().int().describe("ID numérico del Work Item del sprint."),
});

export const AddWorkItemObservationSchema = z.object({
  workItemId: z.number().int().describe("ID numérico del Work Item."),
  type: z.string().default("Observation").describe("Tipo de observación (ej. Observation, Blocker, Delay, Rework, Risk)."),
  content: z.string().min(1).describe("Contenido o comentario de la observación."),
  severity: z.string().default("Low").describe("Severidad (Low, Medium, High, Critical)."),
  isDelay: z.boolean().default(false).describe("Indica si representa un retraso."),
  delayDays: z.number().int().min(0).default(0).describe("Días de retraso asociados."),
  isRework: z.boolean().default(false).describe("Indica si representa retrabajo."),
  collaboratorId: z.number().int().optional().describe("ID del colaborador relacionado (opcional)."),
  collaboratorName: z.string().optional().describe("Nombre o 'yo' del colaborador relacionado (resuelto automáticamente sin pedir ID)."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const GitLabCreateIssueSchema = z.object({
  projectId: z.number().int().optional().describe("ID numérico del proyecto (si se omite, puede usar projectName o el proyecto por defecto)."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto (ej. 'CI', 'Comunidad Informática')."),
  workItemId: z.number().int().describe("ID numérico del Work Item a vincular con un nuevo issue en GitLab."),
  repositoryId: z.number().int().describe("ID numérico del repositorio GitLab destino (consultable con track_get_project_repositories)."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const collaborationTools: ToolDefinition[] = [
  {
    name: "track_get_incidencias",
    description: "Consulta las incidencias del responsable (Asuetos, Vacaciones, Permisos, Omisiones, Incapacidades). Acepta responsibleName o 'yo' sin pedir IDs. Operación 100% LECTURA.",
    schema: GetIncidenciasSchema,
    handler: async (args: unknown) => {
      const parsed = GetIncidenciasSchema.parse(args || {});
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });
      return await incidenceService.getIncidencias(
        resolvedResp.id,
        parsed.year,
        parsed.month,
      );
    },
  },
  {
    name: "track_create_incidencia",
    description: "Registra una incidencia (Asueto, Vacaciones, Permiso, Omisión, Incapacidad). Acepta responsibleName o 'yo' sin pedir IDs (por defecto el usuario autenticado en sesión). Ejecución real por defecto.",
    schema: CreateIncidenciaSchema,
    handler: async (args: unknown) => {
      const parsed = CreateIncidenciaSchema.parse(args || {});
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });
      return await incidenceService.createIncidencia(
        {
          responsibleId: resolvedResp.id,
          type: parsed.type,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          hours: parsed.hours,
          notes: parsed.notes,
        },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_delete_incidencia",
    description: "Elimina una incidencia por su ID. Ejecución real por defecto.",
    schema: DeleteIncidenciaSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteIncidenciaSchema.parse(args || {});
      return await incidenceService.deleteIncidencia(parsed.id, parsed.dryRun);
    },
  },
  {
    name: "track_get_work_item_observations",
    description: "Consulta las observaciones y el resumen de observaciones de un Work Item del sprint (/api/v1/WorkItemObservations/workitem/{workItemId}). Operación 100% LECTURA.",
    schema: GetWorkItemObservationsSchema,
    handler: async (args: unknown) => {
      const parsed = GetWorkItemObservationsSchema.parse(args || {});
      return await workItemObservationService.getWorkItemObservations(parsed.workItemId);
    },
  },
  {
    name: "track_add_work_item_observation",
    description: "Registra una nueva observación sobre un Work Item de sprint (Observation, Blocker, Delay, Rework, Risk). Acepta collaboratorName/'yo' sin pedir IDs. Ejecución real por defecto.",
    schema: AddWorkItemObservationSchema,
    handler: async (args: unknown) => {
      const parsed = AddWorkItemObservationSchema.parse(args || {});
      let targetCollaboratorId = parsed.collaboratorId;
      if (!targetCollaboratorId && parsed.collaboratorName) {
        const resolvedCollab = await resolveResponsibleId({
          name: parsed.collaboratorName,
          allowDefaultToSession: true,
        });
        targetCollaboratorId = resolvedCollab.id;
      }
      return await workItemObservationService.addWorkItemObservation(
        {
          workItemId: parsed.workItemId,
          type: parsed.type,
          content: parsed.content,
          severity: parsed.severity,
          isDelay: parsed.isDelay,
          delayDays: parsed.delayDays,
          isRework: parsed.isRework,
          collaboratorId: targetCollaboratorId,
        },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_gitlab_create_issue",
    description: "Crea un Issue en GitLab directamente a partir de un Work Item de sprint en el repositorio indicado. Ejecución real por defecto.",
    schema: GitLabCreateIssueSchema,
    handler: async (args: unknown) => {
      const parsed = GitLabCreateIssueSchema.parse(args || {});
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;
      return await gitlabService.createIssueFromWorkItem(
        targetProjectId,
        parsed.workItemId,
        parsed.repositoryId,
        parsed.dryRun,
      );
    },
  }
];
