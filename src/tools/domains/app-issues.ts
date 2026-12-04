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

export const GetAppIssuesSchema = z.object({
  id: z.number().int().optional().describe("ID del issue técnico o idea a consultar puntualmente."),
  type: z
    .enum(["Bug", "Idea", "All", "Issue"])
    .default("All")
    .transform((v) => (v === "Issue" ? "Bug" : v))
    .describe("Filtro por tipo de reporte: 'Bug' (fallas/bugs; acepta alias 'Issue'), 'Idea' (propuestas de mejora) o 'All'."),
  status: z.string().optional().describe("Filtro de estado del issue o idea (Open, In Progress, Resolved, Closed)."),
  severity: z.string().optional().describe("Filtro de severidad (Low, Medium, High, Critical)."),
  reportedById: z.number().int().optional().describe("Filtro por ID de quien reportó."),
});

export const ReportAppIssueSchema = z.object({
  title: z.string().min(3).max(200).describe("Título breve del error o propuesta reportada."),
  description: z.string().min(5).max(4000).describe("Descripción detallada del fallo, propuesta o comportamiento observado."),
  type: z
    .enum(["Bug", "Idea", "Issue"])
    .default("Bug")
    .transform((v) => (v === "Issue" ? "Bug" : v))
    .describe("Tipo de reporte permitido por la API: 'Bug' (error técnico; acepta alias 'Issue' convertido a 'Bug') o 'Idea' (propuesta de mejora)."),
  severity: z
    .enum(["Low", "Medium", "High", "Critical"])
    .optional()
    .describe("Severidad técnica. Si se omite, se deduce ('Medium' para Bug, 'Low' para Idea)."),
  pageUrl: z.string().max(500).optional().describe("URL o vista del sistema donde ocurrió el problema o aplicaría la idea."),
  screenshotBase64: z.string().optional().describe("Captura de pantalla en Base64 para adjuntar al reporte (opcional)."),
  screenshotPath: z.string().optional().describe("Ruta local al archivo de captura de pantalla para adjuntar (opcional)."),
  fileName: z.string().optional().describe("Nombre opcional del archivo adjunto (ej. 'error.png', 'captura.jpg')."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const SubmitIdeaSchema = z.object({
  title: z.string().min(3).max(200).describe("Título descriptivo de la idea o propuesta de mejora."),
  description: z.string().min(5).max(4000).describe("Descripción detallada de la propuesta de mejora, valor agregado o flujo esperado."),
  screenshotBase64: z.string().optional().describe("Captura de pantalla, diseño o mock en formato Base64 (opcional)."),
  screenshotPath: z.string().optional().describe("Ruta local al archivo de imagen o mockup para adjuntar como evidencia de la propuesta (opcional)."),
  fileName: z.string().optional().describe("Nombre del archivo adjunto (ej. 'propuesta_mejora.png')."),
  pageUrl: z.string().max(500).optional().describe("URL o sección de la aplicación donde aplicaría la mejora (opcional)."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UpdateAppIssueStatusSchema = z.object({
  id: z.number().int().describe("ID del issue a actualizar."),
  status: z.string().describe("Nuevo estado (In Progress, Resolved, Closed, etc.)."),
  resolutionNotes: z.string().max(2000).optional().describe("Notas técnicas o comentarios sobre la solución del issue."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const appIssuesTools: ToolDefinition[] = [
  {
    name: "track_get_app_issues",
    description: "Consulta y filtra reportes de fallas técnicas ('Bug', alias 'Issue') o propuestas de mejora ('Idea') de la plataforma institucional. Operación 100% LECTURA.",
    schema: GetAppIssuesSchema,
    handler: async (args: unknown) => {
      const parsed = GetAppIssuesSchema.parse(args || {});
      if (parsed.id) {
        return await appIssueService.getAppIssueById(parsed.id);
      }
      return await appIssueService.getAppIssues({
        status: parsed.status,
        severity: parsed.severity,
        reportedById: parsed.reportedById,
        type: parsed.type,
      });
    },
  },
  {
    name: "track_report_app_issue",
    description: "Reporta una falla técnica ('Bug'; acepta también el alias 'Issue' convertido a 'Bug') o una propuesta de mejora ('Idea') en la aplicación institucional, con captura de pantalla opcional. Ejecución real por defecto (use dryRun: true solo para pruebas).",
    schema: ReportAppIssueSchema,
    handler: async (args: unknown) => {
      const parsed = ReportAppIssueSchema.parse(args || {});
      const attachment = resolveScreenshotAttachment({
        screenshotBase64: parsed.screenshotBase64,
        screenshotPath: parsed.screenshotPath,
        fileName: parsed.fileName,
      });

      return await appIssueService.reportAppIssue(
        {
          title: parsed.title,
          description: parsed.description,
          type: parsed.type,
          severity: parsed.severity,
          pageUrl: parsed.pageUrl,
          fileBuffer: attachment.fileBuffer,
          fileName: attachment.fileName,
          contentType: attachment.mimeType,
        },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_submit_idea",
    description: "Registra una propuesta de mejora ('Idea') para la plataforma institucional, con captura de pantalla opcional. Ejecución real por defecto.",
    schema: SubmitIdeaSchema,
    handler: async (args: unknown) => {
      const parsed = SubmitIdeaSchema.parse(args || {});
      const attachment = resolveScreenshotAttachment({
        screenshotBase64: parsed.screenshotBase64,
        screenshotPath: parsed.screenshotPath,
        fileName: parsed.fileName,
      });

      return await appIssueService.reportAppIssue(
        {
          title: parsed.title,
          description: parsed.description,
          type: "Idea",
          severity: "Low",
          pageUrl: parsed.pageUrl,
          fileBuffer: attachment.fileBuffer,
          fileName: attachment.fileName,
          contentType: attachment.mimeType,
        },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_update_app_issue_status",
    description: "Actualiza el estado de un bug o idea (Open, In Progress, Resolved, Closed) y notas de resolución. Ejecución real por defecto.",
    schema: UpdateAppIssueStatusSchema,
    handler: async (args: unknown) => {
      const parsed = UpdateAppIssueStatusSchema.parse(args || {});
      return await appIssueService.updateAppIssueStatus(
        parsed.id,
        {
          status: parsed.status,
          resolutionNotes: parsed.resolutionNotes,
        },
        parsed.dryRun,
      );
    },
  }
];
