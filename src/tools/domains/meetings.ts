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

export const GetMeetingsSchema = z.object({
  startDate: z
    .string()
    .optional()
    .describe("Fecha inicio ISO o YYYY-MM-DD para filtrar reuniones."),
  endDate: z
    .string()
    .optional()
    .describe("Fecha fin ISO o YYYY-MM-DD para filtrar reuniones."),
  activityId: z
    .number()
    .int()
    .optional()
    .describe("ID de actividad para filtrar reuniones vinculadas."),
});

export const CreateMeetingSchema = z.object({
  title: z.string().min(3).describe("Título o asunto de la reunión."),
  description: z.string().optional().describe("Descripción o agenda de la reunión."),
  scheduledDate: z
    .string()
    .describe("Fecha y hora programada en formato ISO 8601 (ej. '2026-12-04T10:30:00-06:00')."),
  durationMinutes: z.number().int().positive().default(30).describe("Duración en minutos (ej. 30, 60)."),
  location: z
    .string()
    .optional()
    .describe("Ubicación física o enlace de Teams (opcional; no se asigna valor fijo si se omite)."),
  type: z
    .number()
    .int()
    .default(0)
    .describe("Tipo de reunión: 0 = Internal, 1 = Client, 2 = Planning, 3 = Review, 4 = Retrospective, 5 = Other."),
  attendeeIds: z
    .array(z.number().int())
    .optional()
    .describe("IDs numéricos de asistentes (opcional si usa attendeeNames)."),
  attendeeNames: z
    .array(z.string())
    .optional()
    .describe("Nombres de asistentes y/o 'yo' (ej. ['yo', 'Isabel Cordero', 'Adrian Garcia']). El MCP busca sus IDs automáticamente; si se omiten asistentes se asigna al usuario en sesión."),
  activityKey: z.string().optional().describe("Clave de la actividad asociada."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UpdateMeetingSchema = z.object({
  id: z.number().int().describe("ID numérico de la reunión a actualizar."),
  title: z.string().optional().describe("Nuevo título o asunto."),
  description: z.string().optional().describe("Nueva descripción o temas tratados."),
  scheduledDate: z.string().optional().describe("Fecha y hora programada en formato ISO 8601."),
  durationMinutes: z.number().int().positive().optional().describe("Duración en minutos."),
  location: z.string().optional().describe("Ubicación o enlace."),
  type: z
    .number()
    .int()
    .optional()
    .describe("Tipo de reunión: 0 = Internal, 1 = Client, 2 = Planning, 3 = Review, 4 = Retrospective, 5 = Other."),
  status: z
    .number()
    .int()
    .optional()
    .describe("Estado de la reunión: 0 = Scheduled, 1 = InProgress, 2 = Completed, 3 = Cancelled."),
  notes: z.string().optional().describe("Bitácora o acuerdos de la reunión."),
  attendeeIds: z.array(z.number().int()).optional().describe("IDs de responsables asistentes."),
  attendeeNames: z
    .array(z.string())
    .optional()
    .describe("Nombres de asistentes y/o 'yo' (resueltos automáticamente a IDs)."),
  activityKey: z.string().optional().describe("Clave de la actividad asociada."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteMeetingSchema = z.object({
  id: z.number().int().describe("ID numérico único de la reunión a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const meetingsTools: ToolDefinition[] = [
  {
    name: "track_get_meetings",
    description: "Consulta las reuniones programadas o concluidas en el sistema. Operación 100% de LECTURA.",
    schema: GetMeetingsSchema,
    handler: async (args: unknown) => {
      const parsed = GetMeetingsSchema.parse(args || {});
      return await meetingService.getMeetings(
        parsed.startDate,
        parsed.endDate,
        parsed.activityId,
      );
    },
  },
  {
    name: "track_create_meeting",
    description: "Registra una nueva reunión en el sistema. Acepta attendeeNames (ej. ['yo', 'Isabel Cordero', 'Adrian Garcia']) resolviendo sus IDs automáticamente contra el catálogo sin pedirlos al usuario; 'yo' corresponde siempre al usuario logueado en sesión. Si no se indican asistentes, asigna automáticamente al usuario en sesión. Códigos type: 0=Internal, 1=Client, 2=Planning, 3=Review, 4=Retrospective, 5=Other. Ejecución real por defecto (use dryRun: true solo para pruebas/propuestas).",
    schema: CreateMeetingSchema,
    handler: async (args: unknown) => {
      const parsed = CreateMeetingSchema.parse(args || {});
      const { attendeeIds, resolvedAttendees } = await resolveAttendeeIds({
        ids: parsed.attendeeIds,
        names: parsed.attendeeNames,
        includeCurrentUserIfEmpty: true,
      });

      const result = await meetingService.createMeeting(
        {
          title: parsed.title,
          description: parsed.description,
          scheduledDate: parsed.scheduledDate,
          durationMinutes: parsed.durationMinutes,
          location: parsed.location,
          type: parsed.type,
          attendeeIds,
          activityKey: parsed.activityKey,
        },
        parsed.dryRun,
      );

      const effectiveDryRun = resolveEffectiveDryRun(parsed.dryRun);
      return {
        ...result,
        resolvedAttendees,
        ...(effectiveDryRun
          ? {
              simulationNotice:
                "La reunión NO fue guardada (dryRun: true). Reenvíe con dryRun: false para registrarla.",
            }
          : {}),
      };
    },
  },
  {
    name: "track_update_meeting",
    description: "Actualiza una reunión existente (título, fecha, duración, ubicación, notas, asistentes, type o status). Acepta attendeeNames y 'yo' sin pedir IDs. Códigos type: 0=Internal, 1=Client, 2=Planning, 3=Review, 4=Retrospective, 5=Other. Códigos status: 0=Scheduled, 1=InProgress, 2=Completed, 3=Cancelled. Ejecución real por defecto.",
    schema: UpdateMeetingSchema,
    handler: async (args: unknown) => {
      const parsed = UpdateMeetingSchema.parse(args || {});
      let attendeeIdsToSend = parsed.attendeeIds;
      let resolvedAttendees: Array<{ id: number; name: string }> | undefined;

      if (parsed.attendeeIds !== undefined || parsed.attendeeNames !== undefined) {
        const resolved = await resolveAttendeeIds({
          ids: parsed.attendeeIds,
          names: parsed.attendeeNames,
          includeCurrentUserIfEmpty: false,
        });
        attendeeIdsToSend = resolved.attendeeIds;
        resolvedAttendees = resolved.resolvedAttendees;
      }

      const result = await meetingService.updateMeeting(
        parsed.id,
        {
          title: parsed.title,
          description: parsed.description,
          scheduledDate: parsed.scheduledDate,
          durationMinutes: parsed.durationMinutes,
          location: parsed.location,
          type: parsed.type,
          status: parsed.status,
          notes: parsed.notes,
          attendeeIds: attendeeIdsToSend,
          activityKey: parsed.activityKey,
        },
        parsed.dryRun,
      );

      return resolvedAttendees ? { ...result, resolvedAttendees } : result;
    },
  },
  {
    name: "track_delete_meeting",
    description: "Elimina una reunión agendada o registrada en el sistema por su ID numérico. Ejecución real por defecto (use dryRun: true solo para simulación).",
    schema: DeleteMeetingSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteMeetingSchema.parse(args || {});
      return await meetingService.deleteMeeting(parsed.id, parsed.dryRun);
    },
  }
];
