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

export const GetSprintWorkItemsSchema = z.object({
  sprintId: z
    .number()
    .int()
    .optional()
    .describe(
      "ID numérico del Sprint a consultar. Si se omite, se resuelve DINÁMICAMENTE el sprint activo actual del proyecto.",
    ),
  projectId: z
    .number()
    .int()
    .optional()
    .describe(
      "ID opcional del proyecto. Si se omite, se utiliza el proyecto predeterminado o la resolución dinámica.",
    ),
  projectName: z
    .string()
    .optional()
    .describe(
      'Nombre o prefijo del proyecto para resolver el sprint dinámicamente (ej. "Comunidad Informática", "CI", "PTO", "SIM").',
    ),
  assignedTo: z
    .string()
    .optional()
    .describe("Filtro opcional por nombre o usuario asignado."),
});

export const SyncSprintsSchema = z.object({
  projectId: z
    .number()
    .int()
    .optional()
    .describe(
      "ID numérico del proyecto a sincronizar con Azure DevOps. Si se omite, se resuelve por nombre o usa el predeterminado.",
    ),
  projectName: z
    .string()
    .optional()
    .describe(
      'Nombre o prefijo del proyecto a sincronizar (ej. "Comunidad Informática", "CI", "PTO").',
    ),
  sprintId: z
    .number()
    .int()
    .optional()
    .describe(
      "ID opcional del sprint específico a sincronizar. Si se omite, sincroniza dinámicamente el sprint activo actual.",
    ),
  fixSyncDates: z
    .boolean()
    .default(false)
    .optional()
    .describe(
      "Si es true, ejecuta primero POST /api/v1/Sprints/fix-sync-dates/{projectId} para reparar fechas de sincronización antes de sincronizar.",
    ),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const SyncSprintWorkItemsSchema = z.object({
  sprintId: z.number().int().describe("ID del Sprint específico cuyos work items se sincronizarán desde Azure DevOps / GitLab."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const sprintsTools: ToolDefinition[] = [
  {
    name: "track_get_sprint_work_items",
    description: "Consulta los Work Items (historias, bugs, tareas) asignados a un Sprint. Si se omite sprintId, resuelve DINÁMICAMENTE el sprint activo actual del proyecto por ventana de fechas. Operación 100% de LECTURA.",
    schema: GetSprintWorkItemsSchema,
    handler: async (args: unknown) => {
      const parsed = GetSprintWorkItemsSchema.parse(args || {});
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;

      return await sprintService.getSprintWorkItems(
        parsed.sprintId,
        targetProjectId,
        parsed.assignedTo,
      );
    },
  },
  {
    name: "track_sync_sprints",
    description: "Sincroniza dinámicamente los Sprints y Work Items de un proyecto con Azure DevOps / Azure Boards (timeout extendido 60s). ADVERTENCIA: La sincronización refleja el estado remoto de Azure DevOps y puede eliminar work items removidos del sprint remoto. Incluye opción fixSyncDates: true si existen fechas de sincronización desfasadas.",
    schema: SyncSprintsSchema,
    handler: async (args: unknown) => {
      const parsed = SyncSprintsSchema.parse(args || {});
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;

      return await sprintService.syncLatestSprintForProject(
        targetProjectId,
        parsed.sprintId,
        parsed.fixSyncDates ?? false,
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_sync_sprint_work_items",
    description: "Sincroniza los work items de un sprint específico desde Azure DevOps / GitLab (timeout extendido 60s). ADVERTENCIA: refleja exactamente el estado remoto y puede eliminar work items removidos del sprint en Azure DevOps.",
    schema: SyncSprintWorkItemsSchema,
    handler: async (args: unknown) => {
      const parsed = SyncSprintWorkItemsSchema.parse(args || {});
      return await sprintService.syncWorkItemsBySprint(parsed.sprintId, parsed.dryRun);
    },
  }
];
