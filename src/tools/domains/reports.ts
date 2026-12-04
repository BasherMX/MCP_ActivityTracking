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

export const GetMetricsAndBalanceSchema = z.object({
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable (omita para usar el usuario autenticado en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable a consultar (se resuelve automáticamente sin pedir ID)."),
  period: z
    .enum(["today", "current_week", "current_month", "custom"])
    .default("current_week")
    .describe("Periodo de cálculo del balance."),
  startDate: z
    .string()
    .optional()
    .describe("Fecha inicio en formato ISO o YYYY-MM-DD (solo si period es custom)."),
  endDate: z
    .string()
    .optional()
    .describe("Fecha fin en formato ISO o YYYY-MM-DD (solo si period es custom)."),
});

export const GetDailyReportSchema = z.object({
  startDate: z.string().optional().describe("Fecha inicio en formato YYYY-MM-DD o ISO 8601 (omita para hoy en America/Mexico_City). Soporta rango de fechas junto con endDate."),
  endDate: z.string().optional().describe("Fecha fin en formato YYYY-MM-DD o ISO 8601 (omita para hoy en America/Mexico_City)."),
  today: z.string().optional().describe("Fecha de referencia 'hoy' (omita para hoy actual en America/Mexico_City)."),
  serviceIds: z.union([z.string(), z.number().int()]).optional().describe("ID o lista de IDs de servicio para filtrar."),
});

export const GetCapacityWorkloadSchema = z.object({
  year: z.number().int().optional().describe("Año a consultar (ej. 2026). Por defecto año actual."),
  month: z.number().int().optional().describe("Mes a consultar (1-12). Por defecto mes actual."),
  projectId: z.number().int().optional().describe("ID de proyecto opcional."),
  responsibleId: z.number().int().optional().describe("ID del responsable a inspeccionar (omita para usar usuario en sesión)."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable a inspeccionar (resuelto automáticamente sin pedir ID)."),
});

export const GetProjectRepositoriesSchema = z.object({
  projectId: z.number().int().describe("ID del proyecto cuyos repositorios y estado CI/CD se consultarán."),
});

export const GetWeeklyReportSchema = z.object({
  year: z.number().int().optional().describe("Año a consultar (por defecto año actual en America/Mexico_City)."),
  week: z.number().int().min(1).max(53).optional().describe("Número de semana ISO (1-53)."),
  projectId: z.number().int().optional().describe("ID numérico del proyecto para filtrar."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto para resolver projectId dinámicamente."),
  productIds: z.array(z.number().int()).optional().describe("IDs de productos para filtrar."),
  responsibleId: z.number().int().optional().describe("ID del responsable para filtrar."),
  responsibleName: z.string().optional().describe("Nombre o 'yo' del responsable (resuelto automáticamente sin pedir ID)."),
  serviceIds: z.array(z.number().int()).optional().describe("IDs de servicios para filtrar."),
});

export const GetExecutiveSummarySchema = z.object({
  year: z.number().int().optional().describe("Año a consultar (por defecto año actual en America/Mexico_City)."),
  month: z.number().int().min(1).max(12).optional().describe("Mes a consultar para KPIs (1-12, por defecto mes actual)."),
  week: z.number().int().min(1).max(53).optional().describe("Semana ISO opcional para el resumen ejecutivo."),
  projectId: z.number().int().optional().describe("ID numérico del proyecto."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto para resolver projectId dinámicamente."),
  responsibleId: z.number().int().optional().describe("ID del responsable."),
  responsibleName: z.string().optional().describe("Nombre o 'yo' del responsable (resuelto automáticamente sin pedir ID)."),
  serviceIds: z.array(z.number().int()).optional().describe("IDs de servicios para filtrar."),
  productIds: z.array(z.number().int()).optional().describe("IDs de productos para filtrar."),
});

export const GetPerformanceSuggestionsSchema = z.object({
  responsibleId: z.number().int().optional().describe("ID del responsable (omita para usar el usuario autenticado en sesión)."),
  responsibleName: z.string().optional().describe("Nombre o 'yo' del responsable (resuelto automáticamente sin pedir ID)."),
  year: z.number().int().optional().describe("Año a consultar (por defecto año actual en America/Mexico_City)."),
  month: z.number().int().min(1).max(12).optional().describe("Mes a consultar (1-12, por defecto mes actual en America/Mexico_City)."),
});

export const CompareCiCdJobsSchema = z.object({
  repositoryId: z.number().int().describe("ID numérico del repositorio a comparar contra los jobs CI/CD estándar."),
});

export const reportsTools: ToolDefinition[] = [
  {
    name: "track_get_metrics_and_balance",
    description: "Calcula el balance de horas laboradas por un responsable vs. la capacidad institucional (semanal o mensual) en tiempo real. Acepta responsibleName o 'yo' sin pedir IDs.",
    schema: GetMetricsAndBalanceSchema,
    handler: async (args: unknown) => {
      const parsed = GetMetricsAndBalanceSchema.parse(args || {});
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });
      return await timesheetService.getWorkBalanceMetrics(
        resolvedResp.id,
        parsed.period,
        parsed.startDate,
        parsed.endDate,
      );
    },
  },
  {
    name: "track_get_daily_report",
    description: "Obtiene el reporte diario consolidado de horas (actividades, etapas y reuniones) y faltantes de captura. Soporta consultas por rango de días enviando startDate + endDate (YYYY-MM-DD). Operación 100% LECTURA.",
    schema: GetDailyReportSchema,
    handler: async (args: unknown) => {
      const parsed = GetDailyReportSchema.parse(args || {});
      return await reportService.getDailyReport(parsed);
    },
  },
  {
    name: "track_get_capacity_workload",
    description: "Consulta la capacidad esperada (semanal/mensual) de una persona y su porcentaje de cumplimiento. Acepta responsibleName o 'yo' sin pedir IDs. Operación 100% LECTURA.",
    schema: GetCapacityWorkloadSchema,
    handler: async (args: unknown) => {
      const parsed = GetCapacityWorkloadSchema.parse(args || {});
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });
      return await reportService.getCapacityWorkload({
        year: parsed.year,
        month: parsed.month,
        projectId: parsed.projectId,
        responsibleId: resolvedResp.id,
      });
    },
  },
  {
    name: "track_get_project_repositories",
    description: "Consulta los repositorios Git vinculados a un proyecto y la información de pipelines CI/CD. Operación 100% LECTURA.",
    schema: GetProjectRepositoriesSchema,
    handler: async (args: unknown) => {
      const parsed = GetProjectRepositoriesSchema.parse(args || {});
      return await reportService.getProjectRepositories(parsed.projectId);
    },
  },
  {
    name: "track_get_weekly_report",
    description: "Obtiene el reporte semanal consolidado (/api/v1/Reports/weekly) filtrable por año, semana ISO, proyecto, productos, responsable (acepta nombre o 'yo') y servicios. Operación 100% LECTURA.",
    schema: GetWeeklyReportSchema,
    handler: async (args: unknown) => {
      const parsed = GetWeeklyReportSchema.parse(args || {});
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
      return await reportService.getWeeklyReport({
        year: parsed.year,
        week: parsed.week,
        projectId: targetProjectId,
        productIds: parsed.productIds,
        responsibleId: targetResponsibleId,
        serviceIds: parsed.serviceIds,
      });
    },
  },
  {
    name: "track_get_executive_summary",
    description: "Obtiene el resumen ejecutivo (/api/v1/Reports/executive-summary) combinado con los KPIs de actividades (/api/v1/Reports/activity-kpis). Acepta projectName y responsibleName/'yo'. Operación 100% LECTURA.",
    schema: GetExecutiveSummarySchema,
    handler: async (args: unknown) => {
      const parsed = GetExecutiveSummarySchema.parse(args || {});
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
      return await reportService.getExecutiveSummary({
        year: parsed.year,
        month: parsed.month,
        week: parsed.week,
        projectId: targetProjectId,
        responsibleId: targetResponsibleId,
        serviceIds: parsed.serviceIds,
        productIds: parsed.productIds,
      });
    },
  },
  {
    name: "track_get_performance_suggestions",
    description: "Consulta las sugerencias de evaluación de desempeño mensual para un responsable (/api/v1/PerformanceEvaluations/suggestions/{responsibleId}/{year}/{month}). Acepta responsibleName/'yo' sin pedir IDs y usa año/mes real actual si se omiten. Operación 100% LECTURA.",
    schema: GetPerformanceSuggestionsSchema,
    handler: async (args: unknown) => {
      const parsed = GetPerformanceSuggestionsSchema.parse(args || {});
      const resolvedResp = await resolveResponsibleId({
        id: parsed.responsibleId,
        name: parsed.responsibleName,
        allowDefaultToSession: true,
      });
      return await performanceService.getPerformanceSuggestions(
        resolvedResp.id,
        parsed.year,
        parsed.month,
      );
    },
  },
  {
    name: "track_compare_cicd_jobs",
    description: "Compara los jobs CI/CD configurados en un repositorio contra los jobs estándar institucionales (/api/v1/StandardCiCdJobs/compare/{repositoryId}). Operación 100% LECTURA.",
    schema: CompareCiCdJobsSchema,
    handler: async (args: unknown) => {
      const parsed = CompareCiCdJobsSchema.parse(args || {});
      return await reportService.compareStandardCiCdJobs(parsed.repositoryId);
    },
  }
];
