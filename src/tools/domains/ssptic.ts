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

export const SspticGetServicesSchema = z.object({});

export const SspticPreviewServiceSchema = z.object({
  idServicio: z.number().int().describe("ID del servicio en la app SSPTIC a previsualizar."),
});

export const SspticLinkSchema = z.object({
  idServicio: z.number().int().describe("ID del servicio en SSPTIC."),
  mode: z.enum(["service", "product"]).describe("Tipo de vinculación: 'service' o 'product'."),
  localServiceId: z.number().int().optional().describe("ID del servicio local (requerido si mode='service')."),
  localProductId: z.number().int().optional().describe("ID del producto local (requerido si mode='product')."),
  claveProductoServicio: z.string().optional().describe("Clave de producto/servicio en SSPTIC (requerido si mode='product')."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const SspticSyncServiceSchema = z.object({
  idServicio: z.number().int().describe("ID del servicio en SSPTIC a sincronizar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const sspticTools: ToolDefinition[] = [
  {
    name: "track_ssptic_get_services",
    description: "Lista los servicios de la app SSPTIC y los servicios/productos locales vinculables. Operación 100% LECTURA.",
    schema: SspticGetServicesSchema,
    handler: async (args: unknown) => {
      SspticGetServicesSchema.parse(args || {});
      return await sspticService.getSspticServicesAndLinkables();
    },
  },
  {
    name: "track_ssptic_preview_service",
    description: "Obtiene la vista previa de un servicio y sus productos en SSPTIC antes de vincular o sincronizar. Operación 100% LECTURA.",
    schema: SspticPreviewServiceSchema,
    handler: async (args: unknown) => {
      const parsed = SspticPreviewServiceSchema.parse(args || {});
      return await sspticService.previewSspticService(parsed.idServicio);
    },
  },
  {
    name: "track_ssptic_link",
    description: "Vincula un servicio o producto local con su equivalente en SSPTIC. Ejecución real por defecto.",
    schema: SspticLinkSchema,
    handler: async (args: unknown) => {
      const parsed = SspticLinkSchema.parse(args || {});
      if (parsed.mode === "service") {
        if (!parsed.localServiceId) {
          throw new Error("Debe proporcionar localServiceId cuando mode='service'.");
        }
        return await sspticService.linkService(parsed.idServicio, parsed.localServiceId, parsed.dryRun);
      }
      if (!parsed.localProductId || !parsed.claveProductoServicio) {
        throw new Error("Debe proporcionar localProductId y claveProductoServicio cuando mode='product'.");
      }
      return await sspticService.linkProduct(
        parsed.idServicio,
        parsed.localProductId,
        parsed.claveProductoServicio,
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_ssptic_sync_service",
    description: "Sincroniza un servicio y sus productos desde SSPTIC hacia la base local (timeout 60s). Ejecución real por defecto.",
    schema: SspticSyncServiceSchema,
    handler: async (args: unknown) => {
      const parsed = SspticSyncServiceSchema.parse(args || {});
      return await sspticService.syncService(parsed.idServicio, parsed.dryRun);
    },
  }
];
