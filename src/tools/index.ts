import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import fs from "node:fs";
import path from "node:path";
import mime from "mime-types";
import { sprintService } from "../services/sprint-service.js";
import { activityService } from "../services/activity-service.js";
import { timesheetService } from "../services/timesheet-service.js";
import { meetingService } from "../services/meeting-service.js";
import { catalogService } from "../services/catalog-service.js";
import { evidenceService } from "../services/evidence-service.js";
import { incidenceService } from "../services/incidence-service.js";
import { appIssueService } from "../services/app-issue-service.js";
import { reportService } from "../services/report-service.js";
import { workItemObservationService } from "../services/work-item-observation-service.js";
import { gitlabService } from "../services/gitlab-service.js";
import { deliverableService } from "../services/deliverable-service.js";
import { performanceService } from "../services/performance-service.js";
import { auditService } from "../services/audit-service.js";
import { serviceCatalogAdminService } from "../services/service-catalog-admin-service.js";
import { sspticService } from "../services/ssptic-service.js";
import { projectProcessService } from "../services/project-process-service.js";
import {
  PRODUCT_PROCESS_TEMPLATE_MD,
  GUIDED_WIZARD_STEPS,
  parseAndValidateProductMarkdown,
} from "../utils/product-template.js";
import { authManager } from "../services/auth-manager.js";
import {
  inferActivityMetadata,
  formatStandardizedTitle,
  cleanEmailOrTicketText,
} from "../utils/nlp-resolver.js";
import {
  getCurrentMexicoDate,
  getCurrentMexicoDateTimeIso,
  resolveEffectiveWorkDate,
} from "../utils/date-utils.js";
import {
  resolveResponsibleId,
  resolveAttendeeIds,
} from "../utils/person-resolver.js";
import { env } from "../config/env.js";
import { getCurrentSession } from "../services/session-context.js";

const DRY_RUN_DESC =
  "Modo simulación opcional (por defecto false = ejecución real). Use dryRun: true únicamente cuando el usuario pida una prueba, simulación o propuesta.";

const WorkEntryItemSchema = z.object({
  notes: z
    .string()
    .optional()
    .describe("Descripción de la mini-actividad o trabajo realizado en la etapa."),
  hoursWorked: z
    .number()
    .positive()
    .describe("Horas invertidas en esta mini-actividad (> 0)."),
  progressDelta: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Porcentaje de avance que aporta esta mini-actividad (0-100). La suma total de la actividad debe llegar al 100%."),
  workDate: z
    .string()
    .optional()
    .describe("Fecha del trabajo (YYYY-MM-DD o ISO 8601). Si se omite, usa la fecha real actual en America/Mexico_City."),
  responsibleId: z
    .number()
    .int()
    .optional()
    .describe("ID del responsable/colaborador que realizó esta mini-actividad."),
  responsibleName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del responsable/colaborador de esta mini-actividad (se resuelve automáticamente sin pedir ID)."),
});

// ============================================================================
// ESQUEMAS ZOD DINÁMICOS Y REACTIVOS
// ============================================================================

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
});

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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteMeetingSchema = z.object({
  id: z.number().int().describe("ID numérico único de la reunión a eliminar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const GetCatalogsSchema = z.object({
  catalog: z
    .enum(["all", "projects", "services", "products", "sprints", "responsibles", "user"])
    .default("all")
    .describe("Catálogo específico: 'all', 'projects', 'services', 'products', 'sprints', 'responsibles' (para buscar personas) o 'user' (usuario autenticado en sesión)."),
  projectId: z
    .number()
    .int()
    .optional()
    .describe("ID opcional de proyecto si se consultan sprints."),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico (ej. 9758) o clave de la actividad (ej. 'CI095') a eliminar permanentemente."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const CancelActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad a cancelar (ej. 9758 o 'CI095')."),
  reason: z.string().optional().describe("Motivo opcional o justificación de la cancelación de la actividad."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const ReopenActivitySchema = z.object({
  id: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico o clave de la actividad a reabrir (ej. 9758 o 'CI095')."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const AttachEvidenceUrlSchema = z.object({
  activityId: z
    .union([z.number().int(), z.string()])
    .describe("ID numérico de la actividad (ej. 9758) o clave de actividad (ej. 'CI095')."),
  url: z.string().url().describe("URL válida de evidencia (Merge Request GitLab, commit, docs)."),
  description: z.string().optional().describe("Descripción del enlace."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteIncidenciaSchema = z.object({
  id: z.number().int().describe("ID numérico de la incidencia a eliminar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const RemoveStageCollaboratorSchema = z.object({
  progressId: z.number().int().describe("ID del progreso de etapa (stageProgressId)."),
  collaboratorId: z.number().int().optional().describe("ID del colaborador a remover (opcional si pasa collaboratorName)."),
  collaboratorName: z
    .string()
    .optional()
    .describe("Nombre o 'yo' del colaborador a remover (resuelto automáticamente)."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const SyncSprintWorkItemsSchema = z.object({
  sprintId: z.number().int().describe("ID del Sprint específico cuyos work items se sincronizarán desde Azure DevOps / GitLab."),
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

function resolveScreenshotAttachment(params: {
  screenshotBase64?: string;
  screenshotPath?: string;
  fileName?: string;
}): { fileBuffer?: Buffer; fileName?: string; mimeType?: string } {
  if (params.screenshotBase64) {
    const raw = params.screenshotBase64.includes(";base64,")
      ? params.screenshotBase64.split(";base64,").pop()!
      : params.screenshotBase64;
    const buffer = Buffer.from(raw, "base64");
    const name = params.fileName || "screenshot.png";
    const mimeType = (mime.lookup(name) as string) || "image/png";
    return { fileBuffer: buffer, fileName: name, mimeType };
  }

  if (params.screenshotPath) {
    const resolved = path.resolve(params.screenshotPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`El archivo de captura no existe en la ruta especificada: ${resolved}`);
    }
    const buffer = fs.readFileSync(resolved);
    const name = params.fileName || path.basename(resolved);
    const mimeType = (mime.lookup(resolved) as string) || "image/png";
    return { fileBuffer: buffer, fileName: name, mimeType };
  }

  return {};
}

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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const SubmitIdeaSchema = z.object({
  title: z.string().min(3).max(200).describe("Título descriptivo de la idea o propuesta de mejora."),
  description: z.string().min(5).max(4000).describe("Descripción detallada de la propuesta de mejora, valor agregado o flujo esperado."),
  screenshotBase64: z.string().optional().describe("Captura de pantalla, diseño o mock en formato Base64 (opcional)."),
  screenshotPath: z.string().optional().describe("Ruta local al archivo de imagen o mockup para adjuntar como evidencia de la propuesta (opcional)."),
  fileName: z.string().optional().describe("Nombre del archivo adjunto (ej. 'propuesta_mejora.png')."),
  pageUrl: z.string().max(500).optional().describe("URL o sección de la aplicación donde aplicaría la mejora (opcional)."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const UpdateAppIssueStatusSchema = z.object({
  id: z.number().int().describe("ID del issue a actualizar."),
  status: z.string().describe("Nuevo estado (In Progress, Resolved, Closed, etc.)."),
  resolutionNotes: z.string().max(2000).optional().describe("Notas técnicas o comentarios sobre la solución del issue."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const GetProjectRepositoriesSchema = z.object({
  projectId: z.number().int().describe("ID del proyecto cuyos repositorios y estado CI/CD se consultarán."),
});

// ============================================================================
// NUEVOS ESQUEMAS ZOD (TOOLS 1, 2, 3, 4, 5, 7, 8, 10 + AUDITORÍA)
// ============================================================================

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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const GitLabCreateIssueSchema = z.object({
  projectId: z.number().int().optional().describe("ID numérico del proyecto (si se omite, puede usar projectName o el proyecto por defecto)."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto (ej. 'CI', 'Comunidad Informática')."),
  workItemId: z.number().int().describe("ID numérico del Work Item a vincular con un nuevo issue en GitLab."),
  repositoryId: z.number().int().describe("ID numérico del repositorio GitLab destino (consultable con track_get_project_repositories)."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const GetDeliverablesSchema = z.object({
  productId: z.number().int().optional().describe("Filtro opcional por ID de producto."),
});

export const CreateDeliverableSchema = z.object({
  name: z.string().min(2).describe("Nombre del entregable a registrar."),
  requiresReview: z.boolean().default(false).describe("Indica si el entregable requiere revisión."),
  productId: z.number().int().positive().describe("ID del producto al que pertenece el entregable."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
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

export const AuditActivityDescriptionsSchema = z.object({
  responsibleIds: z
    .array(z.number().int())
    .optional()
    .describe("IDs de responsables a auditar (por defecto [1, 2, 3, 4, 5, 6, 7, 8, 31])."),
  year: z.number().int().optional().describe("Año a evaluar (por defecto año actual en America/Mexico_City)."),
  month: z.number().int().min(1).max(12).optional().describe("Mes a evaluar (1-12, por defecto mes actual en America/Mexico_City)."),
});

// ============================================================================
// ESQUEMAS ZOD: SERVICIOS, SSPTIC, PRODUCTOS (PLANTILLA), ETAPAS Y PROCESOS
// ============================================================================

export const CreateServiceSchema = z.object({
  name: z.string().min(2).describe("Nombre del nuevo servicio institucional."),
  description: z.string().optional().describe("Descripción del servicio."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const UpdateServiceSchema = z.object({
  id: z.number().int().describe("ID numérico del servicio a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre del servicio."),
  description: z.string().optional().describe("Nueva descripción del servicio."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteServiceSchema = z.object({
  id: z.number().int().describe("ID numérico del servicio a eliminar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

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
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const SspticSyncServiceSchema = z.object({
  idServicio: z.number().int().describe("ID del servicio en SSPTIC a sincronizar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const GetProductProcessTemplateSchema = z.object({
  markdown: z.string().optional().describe("Contenido Markdown de un producto ya escrito para validar contra la plantilla oficial y extraer pasos/entregables."),
  markdownPath: z.string().optional().describe("Ruta local a un archivo .md existente para leer, validar y extraer pasos/entregables."),
  outputPath: z.string().optional().describe("Ruta local opcional donde guardar una copia en blanco de la plantilla .md lista para llenar."),
});

export const GetProductDetailSchema = z.object({
  id: z.number().int().describe("ID numérico del producto a consultar."),
});

export const CreateProductSchema = z.object({
  name: z.string().min(2).optional().describe("Nombre del producto (si se omite, se intenta extraer del Markdown)."),
  serviceId: z.number().int().optional().describe("ID numérico del servicio padre."),
  serviceName: z.string().optional().describe("Nombre del servicio padre (si se omite serviceId, se resuelve por nombre o desde el Markdown)."),
  description: z.string().optional().describe("Descripción corta o resumen objetivo del producto."),
  processFlowMarkdown: z.string().optional().describe("Documento Markdown completo del proceso siguiendo la plantilla oficial."),
  markdownPath: z.string().optional().describe("Ruta local a un archivo .md ya redactado para cargar en processFlowMarkdown."),
  isProposal: z.boolean().default(false).describe("Indica si el producto nace como propuesta/borrador."),
  confirmIncompleteMarkdown: z
    .boolean()
    .default(false)
    .describe("En true confirma explícitamente guardar aunque falten secciones de la plantilla oficial."),
  autoCreateStagesAndDeliverables: z
    .boolean()
    .default(false)
    .describe("Si es true, crea automáticamente las ProcessStages (desde #### Paso N) y Deliverables (desde ## Entregables esperados) extraídos del Markdown."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const UpdateProductSchema = z.object({
  id: z.number().int().describe("ID numérico del producto a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre del producto."),
  serviceId: z.number().int().optional().describe("Nuevo ID de servicio padre."),
  serviceName: z.string().optional().describe("Nombre del servicio padre."),
  description: z.string().optional().describe("Nueva descripción del producto."),
  processFlowMarkdown: z.string().optional().describe("Nuevo Markdown de flujo de proceso."),
  markdownPath: z.string().optional().describe("Ruta local a un archivo .md para actualizar processFlowMarkdown."),
  isProposal: z.boolean().optional().describe("Indica si es propuesta."),
  confirmIncompleteMarkdown: z.boolean().default(false).describe("Confirma guardar aunque el Markdown tenga secciones faltantes."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteProductSchema = z.object({
  id: z.number().int().describe("ID numérico del producto a eliminar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const CreateProcessStageSchema = z.object({
  productId: z.number().int().describe("ID del producto al que pertenece la etapa."),
  name: z.string().min(2).describe("Nombre de la etapa."),
  description: z.string().optional().describe("Descripción técnica de la etapa."),
  order: z.number().int().positive().describe("Orden secuencial de la etapa (1, 2, 3...)."),
  isActive: z.boolean().default(true).describe("Si la etapa está activa."),
  isRepeatable: z.boolean().default(false).describe("Si la etapa puede repetirse en ciclos/retornos."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const UpdateProcessStageSchema = z.object({
  id: z.number().int().describe("ID de la etapa a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre."),
  description: z.string().optional().describe("Nueva descripción."),
  order: z.number().int().positive().optional().describe("Nuevo orden."),
  isActive: z.boolean().optional().describe("Estado activo/inactivo."),
  isRepeatable: z.boolean().optional().describe("Si es repetible."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteProcessStageSchema = z.object({
  id: z.number().int().describe("ID de la etapa a eliminar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const GetProjectProcessesSchema = z.object({
  projectId: z.number().int().optional().describe("ID del proyecto a consultar."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto."),
  processId: z.number().int().optional().describe("ID específico de un proceso de proyecto para ver su detalle y etapas resueltas."),
});

export const ManageProjectProcessSchema = z.object({
  action: z
    .enum(["create", "update", "delete", "add_stage", "update_stage", "delete_stage"])
    .describe("Operación a realizar sobre ProjectProcess."),
  projectId: z.number().int().optional().describe("ID del proyecto (para create)."),
  projectName: z.string().optional().describe("Nombre o prefijo del proyecto (para create)."),
  productId: z.number().int().optional().describe("ID del producto (para create)."),
  processId: z.number().int().optional().describe("ID del proceso (para update, delete, add_stage)."),
  stageId: z.number().int().optional().describe("ID de etapa del proceso (para update_stage, delete_stage)."),
  parentStageId: z.number().int().optional().describe("ID de etapa padre en ProcessStages (para add_stage)."),
  name: z.string().optional().describe("Nombre del proceso o etapa."),
  description: z.string().optional().describe("Descripción del proceso o etapa."),
  order: z.number().int().optional().describe("Orden de la etapa."),
  isActive: z.boolean().optional().describe("Estado activo/inactivo."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const UpdateDeliverableSchema = z.object({
  id: z.number().int().describe("ID del entregable a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre del entregable."),
  requiresReview: z.boolean().optional().describe("Si requiere revisión."),
  productId: z.number().int().optional().describe("Nuevo ID de producto asociado."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

export const DeleteDeliverableSchema = z.object({
  id: z.number().int().describe("ID del entregable a eliminar."),
  dryRun: z.boolean().default(false).describe(DRY_RUN_DESC),
});

// ============================================================================
// DEFINICIÓN DE TOOLS PARA EL PROTOCOLO MCP
// ============================================================================

export function getToolDefinitions() {
  const toJsonSchemaClean = (schema: z.ZodTypeAny) => {
    const json = zodToJsonSchema(schema, { target: "jsonSchema7" }) as any;
    delete json.$schema;
    return json;
  };

  return [
    {
      name: "track_get_sprint_work_items",
      description:
        "Consulta los Work Items (historias, bugs, tareas) asignados a un Sprint. Si se omite sprintId, resuelve DINÁMICAMENTE el sprint activo actual del proyecto por ventana de fechas. Operación 100% de LECTURA.",
      inputSchema: toJsonSchemaClean(GetSprintWorkItemsSchema),
    },
    {
      name: "track_sync_sprints",
      description:
        "Sincroniza dinámicamente los Sprints y Work Items de un proyecto con Azure DevOps / Azure Boards (timeout extendido 60s). ADVERTENCIA: La sincronización refleja el estado remoto de Azure DevOps y puede eliminar work items removidos del sprint remoto. Incluye opción fixSyncDates: true si existen fechas de sincronización desfasadas.",
      inputSchema: toJsonSchemaClean(SyncSprintsSchema),
    },
    {
      name: "track_get_my_activities",
      description:
        "Consulta las actividades asignadas al responsable o usuario autenticado en sesión, incluyendo aquellas donde participa como colaborador de etapa (etiquetando roleInActivity: 'responsible' vs 'collaborator'). Acepta responsibleName o 'yo' sin pedir IDs. Operación 100% de LECTURA.",
      inputSchema: toJsonSchemaClean(GetMyActivitiesSchema),
    },
    {
      name: "track_search_activities",
      description:
        "Buscador global de actividades en todo el sistema por clave (ej. 'G114', 'CI095'), descripción, proyecto o responsable. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(SearchActivitiesSchema),
    },
    {
      name: "track_get_activity_detail",
      description:
        "Obtiene el detalle completo de una actividad por su ID numérico o clave alfanumérica (ej. 9758, 'CI095', 'G114'). Operación 100% de LECTURA.",
      inputSchema: toJsonSchemaClean(GetActivityDetailSchema),
    },
    {
      name: "track_get_metrics_and_balance",
      description:
        "Calcula el balance de horas laboradas por un responsable vs. la capacidad institucional (semanal o mensual) en tiempo real. Acepta responsibleName o 'yo' sin pedir IDs.",
      inputSchema: toJsonSchemaClean(GetMetricsAndBalanceSchema),
    },
    {
      name: "track_get_meetings",
      description:
        "Consulta las reuniones programadas o concluidas en el sistema. Operación 100% de LECTURA.",
      inputSchema: toJsonSchemaClean(GetMeetingsSchema),
    },
    {
      name: "track_create_meeting",
      description:
        "Registra una nueva reunión en el sistema. Acepta attendeeNames (ej. ['yo', 'Isabel Cordero', 'Adrian Garcia']) resolviendo sus IDs automáticamente contra el catálogo sin pedirlos al usuario; 'yo' corresponde siempre al usuario logueado en sesión. Si no se indican asistentes, asigna automáticamente al usuario en sesión. Códigos type: 0=Internal, 1=Client, 2=Planning, 3=Review, 4=Retrospective, 5=Other. Ejecución real por defecto (use dryRun: true solo para pruebas/propuestas).",
      inputSchema: toJsonSchemaClean(CreateMeetingSchema),
    },
    {
      name: "track_update_meeting",
      description:
        "Actualiza una reunión existente (título, fecha, duración, ubicación, notas, asistentes, type o status). Acepta attendeeNames y 'yo' sin pedir IDs. Códigos type: 0=Internal, 1=Client, 2=Planning, 3=Review, 4=Retrospective, 5=Other. Códigos status: 0=Scheduled, 1=InProgress, 2=Completed, 3=Cancelled. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateMeetingSchema),
    },
    {
      name: "track_delete_meeting",
      description:
        "Elimina una reunión agendada o registrada en el sistema por su ID numérico. Ejecución real por defecto (use dryRun: true solo para simulación).",
      inputSchema: toJsonSchemaClean(DeleteMeetingSchema),
    },
    {
      name: "track_get_catalogs",
      description:
        "Consulta los catálogos en tiempo real y la fecha actual del servidor (America/Mexico_City). Valores válidos para 'catalog': 'all', 'projects', 'services', 'products', 'sprints', 'responsibles' (para buscar personas) y 'user' (usuario autenticado en sesión). Operación 100% de LECTURA.",
      inputSchema: toJsonSchemaClean(GetCatalogsSchema),
    },
    {
      name: "track_get_process_stages",
      description:
        "Consulta las etapas de proceso configuradas para un producto o el historial completo de ciclos y etapas de una actividad.",
      inputSchema: toJsonSchemaClean(GetProcessStagesSchema),
    },
    {
      name: "track_advance_process_stage",
      description:
        "Gestiona el flujo Ciclo -> Etapas -> Mini-actividades (StageWorkEntries). Si la etapa ya existe en el ciclo actual (y forceNewCycle es false), reutiliza su stageProgressId sin abrir un nuevo ciclo, permitiendo registrar una o múltiples mini-actividades (workEntries) y asignar automáticamente colaboradores distintos por mini-actividad. El total de progressDelta en la actividad debe sumar 100%. Valida fechas (default hoy MX), horas y suma<=100% ANTES de modificar datos. Acepta assignedToName/'yo' y responsibleName/'yo' sin pedir IDs. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(AdvanceProcessStageSchema),
    },
    {
      name: "track_get_observations",
      description: "Consulta las observaciones y notas registradas en una actividad.",
      inputSchema: toJsonSchemaClean(GetObservationsSchema),
    },
    {
      name: "track_add_observation",
      description:
        "Agrega una nota u observación (General, Blocker, Agreement, Risk, Resolución, etc.) a una actividad. Acepta collaboratorName o 'yo' sin pedir IDs. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(AddObservationSchema),
    },
    {
      name: "track_create_activity",
      description:
        "Registra una nueva actividad asignada por defecto al usuario autenticado en sesión (o al indicado en responsibleName/'yo'/responsibleId). Si se omite estimatedStartDate, usa la fecha real actual (America/Mexico_City). Preserva íntegramente el texto de descripción sin borrar nombres de proyecto intermedios. Para 'Diseño' usa 'Desing'. Ejecución real por defecto (use dryRun: true solo para propuestas/pruebas).",
      inputSchema: toJsonSchemaClean(CreateActivitySchema),
    },
    {
      name: "track_update_activity",
      description:
        "Actualiza campos de una actividad preservando el resto. Acepta responsibleName o 'yo' sin pedir IDs. Si autoComplete es true (en modo real), tras actualizar invoca automáticamente el cierre formal de la actividad. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateActivitySchema),
    },
    {
      name: "track_close_activity",
      description:
        "Concluye y cierra formalmente una actividad (complete). Regla estricta: requiere 100% de avance acumulado (salvo force: true). Usa la fecha real actual (America/Mexico_City) si no se especifica fecha. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CloseActivitySchema),
    },
    {
      name: "track_cancel_activity",
      description:
        "Cancela una actividad en curso cerrando la etapa activa (estado Cancelled). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CancelActivitySchema),
    },
    {
      name: "track_reopen_activity",
      description:
        "Reabre una actividad previamente completada o cancelada reactivando su última etapa. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(ReopenActivitySchema),
    },
    {
      name: "track_get_current_process_stage",
      description:
        "Consulta la etapa del proceso actualmente activa de una actividad (stageProgressId, stageId, nombre, orden, ciclo, responsable y horas). Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetCurrentProcessStageSchema),
    },
    {
      name: "track_delete_activity",
      description:
        "Elimina permanentemente una actividad por su ID numérico o clave. Ejecución real por defecto (use dryRun: true para simular).",
      inputSchema: toJsonSchemaClean(DeleteActivitySchema),
    },
    {
      name: "track_log_work_hours",
      description:
        "Registra una o múltiples mini-actividades (StageWorkEntries) de horas y avance porcentual en la etapa del ciclo vigente de una actividad. Si se omite stageProgressId, lo resuelve automáticamente desde el historial de etapas del ciclo actual. Si se omite workDate, usa la fecha real actual (America/Mexico_City) y advierte si es retroactivo. progressDelta es opcional (default 0) y la suma total de la actividad debe dar 100%. Acepta responsibleName/'yo' sin pedir IDs. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(LogWorkHoursSchema),
    },
    {
      name: "track_upload_evidence_file",
      description:
        "Adjunta un archivo de evidencia a una actividad. IMPORTANTE: si el servidor MCP corre en un contenedor o entorno remoto sin acceso al disco local del usuario, envíe el contenido en 'fileContentBase64' (para PDFs, imágenes o binarios) o 'content' (para texto/markdown) junto con 'fileName'. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UploadEvidenceFileSchema),
    },
    {
      name: "track_attach_evidence_url",
      description: "Adjunta una URL de evidencia a una actividad. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(AttachEvidenceUrlSchema),
    },
    {
      name: "track_get_incidencias",
      description:
        "Consulta las incidencias del responsable (Asuetos, Vacaciones, Permisos, Omisiones, Incapacidades). Acepta responsibleName o 'yo' sin pedir IDs. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetIncidenciasSchema),
    },
    {
      name: "track_create_incidencia",
      description:
        "Registra una incidencia (Asueto, Vacaciones, Permiso, Omisión, Incapacidad). Acepta responsibleName o 'yo' sin pedir IDs (por defecto el usuario autenticado en sesión). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CreateIncidenciaSchema),
    },
    {
      name: "track_delete_incidencia",
      description: "Elimina una incidencia por su ID. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(DeleteIncidenciaSchema),
    },
    {
      name: "track_add_stage_collaborator",
      description:
        "Asigna un colaborador formal a una etapa de proceso (stageProgressId). Acepta responsibleName o 'yo' sin pedir IDs. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(AddStageCollaboratorSchema),
    },
    {
      name: "track_remove_stage_collaborator",
      description:
        "Remueve un colaborador de una etapa de proceso. Acepta collaboratorName o 'yo' además de collaboratorId. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(RemoveStageCollaboratorSchema),
    },
    {
      name: "track_sync_sprint_work_items",
      description:
        "Sincroniza los work items de un sprint específico desde Azure DevOps / GitLab (timeout extendido 60s). ADVERTENCIA: refleja exactamente el estado remoto y puede eliminar work items removidos del sprint en Azure DevOps.",
      inputSchema: toJsonSchemaClean(SyncSprintWorkItemsSchema),
    },
    {
      name: "track_get_daily_report",
      description:
        "Obtiene el reporte diario consolidado de horas (actividades, etapas y reuniones) y faltantes de captura. Soporta consultas por rango de días enviando startDate + endDate (YYYY-MM-DD). Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetDailyReportSchema),
    },
    {
      name: "track_get_capacity_workload",
      description:
        "Consulta la capacidad esperada (semanal/mensual) de una persona y su porcentaje de cumplimiento. Acepta responsibleName o 'yo' sin pedir IDs. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetCapacityWorkloadSchema),
    },
    {
      name: "track_get_app_issues",
      description:
        "Consulta y filtra reportes de fallas técnicas ('Bug', alias 'Issue') o propuestas de mejora ('Idea') de la plataforma institucional. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetAppIssuesSchema),
    },
    {
      name: "track_report_app_issue",
      description:
        "Reporta una falla técnica ('Bug'; acepta también el alias 'Issue' convertido a 'Bug') o una propuesta de mejora ('Idea') en la aplicación institucional, con captura de pantalla opcional. Ejecución real por defecto (use dryRun: true solo para pruebas).",
      inputSchema: toJsonSchemaClean(ReportAppIssueSchema),
    },
    {
      name: "track_submit_idea",
      description:
        "Registra una propuesta de mejora ('Idea') para la plataforma institucional, con captura de pantalla opcional. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(SubmitIdeaSchema),
    },
    {
      name: "track_update_app_issue_status",
      description:
        "Actualiza el estado de un bug o idea (Open, In Progress, Resolved, Closed) y notas de resolución. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateAppIssueStatusSchema),
    },
    {
      name: "track_get_project_repositories",
      description:
        "Consulta los repositorios Git vinculados a un proyecto y la información de pipelines CI/CD. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetProjectRepositoriesSchema),
    },
    // --- NUEVAS TOOLS ---
    {
      name: "track_get_weekly_report",
      description:
        "Obtiene el reporte semanal consolidado (/api/v1/Reports/weekly) filtrable por año, semana ISO, proyecto, productos, responsable (acepta nombre o 'yo') y servicios. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetWeeklyReportSchema),
    },
    {
      name: "track_get_executive_summary",
      description:
        "Obtiene el resumen ejecutivo (/api/v1/Reports/executive-summary) combinado con los KPIs de actividades (/api/v1/Reports/activity-kpis). Acepta projectName y responsibleName/'yo'. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetExecutiveSummarySchema),
    },
    {
      name: "track_get_work_item_observations",
      description:
        "Consulta las observaciones y el resumen de observaciones de un Work Item del sprint (/api/v1/WorkItemObservations/workitem/{workItemId}). Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetWorkItemObservationsSchema),
    },
    {
      name: "track_add_work_item_observation",
      description:
        "Registra una nueva observación sobre un Work Item de sprint (Observation, Blocker, Delay, Rework, Risk). Acepta collaboratorName/'yo' sin pedir IDs. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(AddWorkItemObservationSchema),
    },
    {
      name: "track_list_activity_evidence",
      description:
        "Lista todas las evidencias (archivos y URLs) adjuntas a una actividad por su ID o clave. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(ListActivityEvidenceSchema),
    },
    {
      name: "track_delete_activity_evidence",
      description:
        "Elimina una evidencia específica de una actividad por activityId y evidenceId. Ejecución real por defecto (use dryRun: true para simular).",
      inputSchema: toJsonSchemaClean(DeleteActivityEvidenceSchema),
    },
    {
      name: "track_gitlab_create_issue",
      description:
        "Crea un Issue en GitLab directamente a partir de un Work Item de sprint en el repositorio indicado. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(GitLabCreateIssueSchema),
    },
    {
      name: "track_get_deliverables",
      description:
        "Lista los entregables registrados en el sistema (/api/v1/Deliverables), con filtro opcional por productId. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetDeliverablesSchema),
    },
    {
      name: "track_create_deliverable",
      description:
        "Registra un nuevo entregable asociado a un producto (/api/v1/Deliverables). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CreateDeliverableSchema),
    },
    {
      name: "track_get_performance_suggestions",
      description:
        "Consulta las sugerencias de evaluación de desempeño mensual para un responsable (/api/v1/PerformanceEvaluations/suggestions/{responsibleId}/{year}/{month}). Acepta responsibleName/'yo' sin pedir IDs y usa año/mes real actual si se omiten. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetPerformanceSuggestionsSchema),
    },
    {
      name: "track_compare_cicd_jobs",
      description:
        "Compara los jobs CI/CD configurados en un repositorio contra los jobs estándar institucionales (/api/v1/StandardCiCdJobs/compare/{repositoryId}). Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(CompareCiCdJobsSchema),
    },
    {
      name: "track_audit_activity_descriptions",
      description:
        "Auditor de calidad documental con mínimo número de peticiones a la API (máx. 2 llamadas). Evalúa las descripciones de actividades del mes actual (por defecto usuarios ID 1..8 y 31) contra la fórmula '[Verbo en infinitivo] + [objeto específico] + para + [propósito o resultado esperado]', generando el documento Markdown '# Cuadro comparativo de redacción de actividades' con semáforos (✅/🟡/🔴), propuestas de redacción y sección '## Resumen' con conteo verificado. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(AuditActivityDescriptionsSchema),
    },
    {
      name: "track_create_service",
      description: "Crea un nuevo servicio institucional (/api/v1/Services). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CreateServiceSchema),
    },
    {
      name: "track_update_service",
      description: "Actualiza un servicio existente (/api/v1/Services/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateServiceSchema),
    },
    {
      name: "track_delete_service",
      description: "Elimina un servicio por su ID (/api/v1/Services/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(DeleteServiceSchema),
    },
    {
      name: "track_ssptic_get_services",
      description: "Lista los servicios de la app SSPTIC y los servicios/productos locales vinculables. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(SspticGetServicesSchema),
    },
    {
      name: "track_ssptic_preview_service",
      description: "Obtiene la vista previa de un servicio y sus productos en SSPTIC antes de vincular o sincronizar. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(SspticPreviewServiceSchema),
    },
    {
      name: "track_ssptic_link",
      description: "Vincula un servicio o producto local con su equivalente en SSPTIC. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(SspticLinkSchema),
    },
    {
      name: "track_ssptic_sync_service",
      description: "Sincroniza un servicio y sus productos desde SSPTIC hacia la base local (timeout 60s). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(SspticSyncServiceSchema),
    },
    {
      name: "track_get_product_process_template",
      description:
        "Devuelve la plantilla .md en blanco homologada (PROC-*) lista para llenar y la guía paso a paso (5 bloques) para acompañar al usuario al crear un producto desde cero. También valida un .md existente (por texto o ruta) extrayendo metadatos, pasos (ProcessStages) y entregables (Deliverables). Operación de LECTURA.",
      inputSchema: toJsonSchemaClean(GetProductProcessTemplateSchema),
    },
    {
      name: "track_get_product_detail",
      description: "Consulta el detalle completo de un producto incluyendo su processFlowMarkdown (/api/v1/Products/{id}). Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetProductDetailSchema),
    },
    {
      name: "track_create_product",
      description:
        "Crea un nuevo producto con su plantilla processFlowMarkdown (puede venir por texto o desde un archivo .md en markdownPath). Valida contra la plantilla oficial: si faltan secciones y confirmIncompleteMarkdown es false, detiene el guardado y devuelve los faltantes para pedir confirmación al usuario. Soporta autoCreateStagesAndDeliverables: true para crear en cascada el Producto + ProcessStages + Deliverables extraídos del Markdown. Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CreateProductSchema),
    },
    {
      name: "track_update_product",
      description: "Actualiza un producto existente y/o su processFlowMarkdown (/api/v1/Products/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateProductSchema),
    },
    {
      name: "track_delete_product",
      description: "Elimina un producto por su ID (/api/v1/Products/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(DeleteProductSchema),
    },
    {
      name: "track_create_process_stage",
      description: "Crea una etapa de proceso para un producto (/api/v1/process-stages). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(CreateProcessStageSchema),
    },
    {
      name: "track_update_process_stage",
      description: "Actualiza una etapa de proceso existente (/api/v1/process-stages/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateProcessStageSchema),
    },
    {
      name: "track_delete_process_stage",
      description: "Elimina una etapa de proceso por su ID (/api/v1/process-stages/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(DeleteProcessStageSchema),
    },
    {
      name: "track_get_project_processes",
      description: "Consulta los procesos configurados por proyecto o el detalle/etapas resueltas de un ProjectProcess. Operación 100% LECTURA.",
      inputSchema: toJsonSchemaClean(GetProjectProcessesSchema),
    },
    {
      name: "track_manage_project_process",
      description: "Gestiona procesos específicos por proyecto y sus etapas (create, update, delete, add_stage, update_stage, delete_stage). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(ManageProjectProcessSchema),
    },
    {
      name: "track_update_deliverable",
      description: "Actualiza un entregable existente (/api/v1/Deliverables/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(UpdateDeliverableSchema),
    },
    {
      name: "track_delete_deliverable",
      description: "Elimina un entregable por su ID (/api/v1/Deliverables/{id}). Ejecución real por defecto.",
      inputSchema: toJsonSchemaClean(DeleteDeliverableSchema),
    },
  ];
}

// ============================================================================
// HELPERS DE RESOLUCIÓN
// ============================================================================

async function resolveProjectIdOptional(
  projectId?: number,
  projectName?: string,
): Promise<number | undefined> {
  if (projectId) return projectId;
  if (!projectName || !projectName.trim()) return undefined;
  const liveProjects = await catalogService.getProjects();
  const q = projectName.toLowerCase().trim();
  const found = liveProjects.find(
    (p) =>
      p.name?.toLowerCase().includes(q) ||
      p.prefix?.toLowerCase() === q,
  );
  return found?.id;
}

// ============================================================================
// DESPACHADOR CENTRAL DE LLAMADAS (CALL TOOL)
// ============================================================================

export async function handleToolCall(
  name: string,
  args: unknown,
): Promise<any> {
  switch (name) {
    case "track_get_sprint_work_items": {
      const parsed = GetSprintWorkItemsSchema.parse(args || {});
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;

      return await sprintService.getSprintWorkItems(
        parsed.sprintId,
        targetProjectId,
        parsed.assignedTo,
      );
    }

    case "track_sync_sprints": {
      const parsed = SyncSprintsSchema.parse(args || {});
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;

      return await sprintService.syncLatestSprintForProject(
        targetProjectId,
        parsed.sprintId,
        parsed.fixSyncDates ?? false,
      );
    }

    case "track_get_my_activities": {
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
    }

    case "track_search_activities": {
      const parsed = SearchActivitiesSchema.parse(args || {});
      return await activityService.searchActivities(
        parsed.query,
        parsed.responsibleName,
        parsed.status,
        parsed.limit,
      );
    }

    case "track_get_activity_detail": {
      const parsed = GetActivityDetailSchema.parse(args || {});
      return await activityService.getActivityDetail(parsed.id);
    }

    case "track_get_metrics_and_balance": {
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
    }

    case "track_get_meetings": {
      const parsed = GetMeetingsSchema.parse(args || {});
      return await meetingService.getMeetings(
        parsed.startDate,
        parsed.endDate,
        parsed.activityId,
      );
    }

    case "track_create_meeting": {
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

      return {
        ...result,
        resolvedAttendees,
        ...(parsed.dryRun
          ? {
              simulationNotice:
                "La reunión NO fue guardada (dryRun: true). Reenvíe con dryRun: false para registrarla.",
            }
          : {}),
      };
    }

    case "track_update_meeting": {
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
    }

    case "track_delete_meeting": {
      const parsed = DeleteMeetingSchema.parse(args || {});
      return await meetingService.deleteMeeting(parsed.id, parsed.dryRun);
    }

    case "track_get_catalogs": {
      const parsed = GetCatalogsSchema.parse(args || {});
      const serverCurrentDate = getCurrentMexicoDate();
      const serverCurrentDateTime = getCurrentMexicoDateTimeIso();

      if (parsed.catalog === "projects") {
        const projects = await catalogService.getProjects();
        return { serverCurrentDate, serverCurrentDateTime, projects };
      }
      if (parsed.catalog === "services") {
        const services = await catalogService.getServices();
        return { serverCurrentDate, serverCurrentDateTime, services };
      }
      if (parsed.catalog === "products") {
        const products = await catalogService.getProducts();
        return { serverCurrentDate, serverCurrentDateTime, products };
      }
      if (parsed.catalog === "sprints") {
        const sprints = await catalogService.getSprints(parsed.projectId);
        return { serverCurrentDate, serverCurrentDateTime, sprints };
      }
      if (parsed.catalog === "responsibles") {
        const responsibles = await catalogService.getResponsibles();
        return { serverCurrentDate, serverCurrentDateTime, responsibles };
      }
      if (parsed.catalog === "user") {
        await authManager.getValidToken();
        const user = authManager.getCachedResponsible();
        return {
          serverCurrentDate,
          serverCurrentDateTime,
          authenticatedUser: {
            id: authManager.getResponsibleId(),
            fullName: authManager.getResponsibleName(),
            username: getCurrentSession()?.username || env.AUTH_USERNAME || "usuario.sesion",
            defaultServiceId: authManager.getDefaultServiceId(),
            details: user,
          },
        };
      }
      const summary = await catalogService.getAllCatalogsSummary();
      summary.serverCurrentDate = serverCurrentDate;
      summary.serverCurrentDateTime = serverCurrentDateTime;
      summary.authenticatedUser = {
        id: authManager.getResponsibleId(),
        fullName: authManager.getResponsibleName(),
        username: getCurrentSession()?.username || env.AUTH_USERNAME || "usuario.sesion",
        defaultServiceId: authManager.getDefaultServiceId(),
      };
      return summary;
    }

    case "track_create_activity": {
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
    }

    case "track_update_activity": {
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
      if (parsed.autoComplete && !parsed.dryRun && !parsed.autoAdvanceStages) {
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
    }

    case "track_get_process_stages": {
      const parsed = GetProcessStagesSchema.parse(args || {});
      if (parsed.productId) {
        return await activityService.getProcessStagesByProduct(parsed.productId);
      }
      if (parsed.activityId) {
        const numericId = await activityService.resolveNumericActivityId(parsed.activityId);
        return await activityService.getProcessStageHistory(numericId);
      }
      throw new Error("Debe proporcionar productId o activityId para consultar las etapas.");
    }

    case "track_advance_process_stage": {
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
            const entryResp = await resolveResponsibleId({
              id: entry.responsibleId,
              name: entry.responsibleName,
              allowDefaultToSession: false,
            }).catch(() => resolvedAssigned);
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
    }

    case "track_get_observations": {
      const parsed = GetObservationsSchema.parse(args || {});
      const numericId = await activityService.resolveNumericActivityId(parsed.activityId);
      return await activityService.getObservations(numericId);
    }

    case "track_add_observation": {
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
    }

    case "track_close_activity": {
      const parsed = CloseActivitySchema.parse(args || {});
      return await activityService.closeActivity(
        parsed.id,
        parsed.notes,
        parsed.actualCompletionDate,
        parsed.dryRun,
        parsed.force,
      );
    }

    case "track_cancel_activity": {
      const parsed = CancelActivitySchema.parse(args || {});
      return await activityService.cancelActivity(parsed.id, parsed.reason, parsed.dryRun);
    }

    case "track_reopen_activity": {
      const parsed = ReopenActivitySchema.parse(args || {});
      return await activityService.reopenActivity(parsed.id, parsed.dryRun);
    }

    case "track_get_current_process_stage": {
      const parsed = GetCurrentProcessStageSchema.parse(args || {});
      return await activityService.getCurrentProcessStage(parsed.activityId);
    }

    case "track_delete_activity": {
      const parsed = DeleteActivitySchema.parse(args || {});
      return await activityService.deleteActivity(parsed.id, parsed.dryRun);
    }

    case "track_log_work_hours": {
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
    }

    case "track_upload_evidence_file": {
      const parsed = UploadEvidenceFileSchema.parse(args || {});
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
    }

    case "track_attach_evidence_url": {
      const parsed = AttachEvidenceUrlSchema.parse(args || {});
      return await evidenceService.attachEvidenceUrl(
        parsed.activityId,
        parsed.url,
        parsed.description,
        parsed.dryRun,
      );
    }

    case "track_get_incidencias": {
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
    }

    case "track_create_incidencia": {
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
    }

    case "track_delete_incidencia": {
      const parsed = DeleteIncidenciaSchema.parse(args || {});
      return await incidenceService.deleteIncidencia(parsed.id, parsed.dryRun);
    }

    case "track_add_stage_collaborator": {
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
    }

    case "track_remove_stage_collaborator": {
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
    }

    case "track_sync_sprint_work_items": {
      const parsed = SyncSprintWorkItemsSchema.parse(args || {});
      return await sprintService.syncWorkItemsBySprint(parsed.sprintId);
    }

    case "track_get_daily_report": {
      const parsed = GetDailyReportSchema.parse(args || {});
      return await reportService.getDailyReport(parsed);
    }

    case "track_get_capacity_workload": {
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
    }

    case "track_get_app_issues": {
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
    }

    case "track_report_app_issue": {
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
    }

    case "track_submit_idea": {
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
    }

    case "track_update_app_issue_status": {
      const parsed = UpdateAppIssueStatusSchema.parse(args || {});
      return await appIssueService.updateAppIssueStatus(
        parsed.id,
        {
          status: parsed.status,
          resolutionNotes: parsed.resolutionNotes,
        },
        parsed.dryRun,
      );
    }

    case "track_get_project_repositories": {
      const parsed = GetProjectRepositoriesSchema.parse(args || {});
      return await reportService.getProjectRepositories(parsed.projectId);
    }

    // --- NUEVAS TOOLS (1, 2, 3, 4, 5, 7, 8, 10 + AUDITORÍA) ---

    case "track_get_weekly_report": {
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
    }

    case "track_get_executive_summary": {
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
    }

    case "track_get_work_item_observations": {
      const parsed = GetWorkItemObservationsSchema.parse(args || {});
      return await workItemObservationService.getWorkItemObservations(parsed.workItemId);
    }

    case "track_add_work_item_observation": {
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
    }

    case "track_list_activity_evidence": {
      const parsed = ListActivityEvidenceSchema.parse(args || {});
      return await evidenceService.listActivityEvidence(parsed.activityId);
    }

    case "track_delete_activity_evidence": {
      const parsed = DeleteActivityEvidenceSchema.parse(args || {});
      return await evidenceService.deleteActivityEvidence(
        parsed.activityId,
        parsed.evidenceId,
        parsed.dryRun,
      );
    }

    case "track_gitlab_create_issue": {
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
    }

    case "track_get_deliverables": {
      const parsed = GetDeliverablesSchema.parse(args || {});
      return await deliverableService.getDeliverables(parsed.productId);
    }

    case "track_create_deliverable": {
      const parsed = CreateDeliverableSchema.parse(args || {});
      return await deliverableService.createDeliverable(
        {
          name: parsed.name,
          requiresReview: parsed.requiresReview,
          productId: parsed.productId,
        },
        parsed.dryRun,
      );
    }

    case "track_get_performance_suggestions": {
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
    }

    case "track_compare_cicd_jobs": {
      const parsed = CompareCiCdJobsSchema.parse(args || {});
      return await reportService.compareStandardCiCdJobs(parsed.repositoryId);
    }

    case "track_audit_activity_descriptions": {
      const parsed = AuditActivityDescriptionsSchema.parse(args || {});
      return await auditService.auditActivityDescriptions({
        responsibleIds: parsed.responsibleIds,
        year: parsed.year,
        month: parsed.month,
      });
    }

    // --- SERVICIOS, SSPTIC, PRODUCTOS, ETAPAS, PROCESOS Y ENTREGABLES ---

    case "track_create_service": {
      const parsed = CreateServiceSchema.parse(args || {});
      return await serviceCatalogAdminService.createService(
        { name: parsed.name, description: parsed.description },
        parsed.dryRun,
      );
    }

    case "track_update_service": {
      const parsed = UpdateServiceSchema.parse(args || {});
      return await serviceCatalogAdminService.updateService(
        parsed.id,
        { name: parsed.name, description: parsed.description },
        parsed.dryRun,
      );
    }

    case "track_delete_service": {
      const parsed = DeleteServiceSchema.parse(args || {});
      return await serviceCatalogAdminService.deleteService(parsed.id, parsed.dryRun);
    }

    case "track_ssptic_get_services": {
      SspticGetServicesSchema.parse(args || {});
      return await sspticService.getSspticServicesAndLinkables();
    }

    case "track_ssptic_preview_service": {
      const parsed = SspticPreviewServiceSchema.parse(args || {});
      return await sspticService.previewSspticService(parsed.idServicio);
    }

    case "track_ssptic_link": {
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
    }

    case "track_ssptic_sync_service": {
      const parsed = SspticSyncServiceSchema.parse(args || {});
      return await sspticService.syncService(parsed.idServicio, parsed.dryRun);
    }

    case "track_get_product_process_template": {
      const parsed = GetProductProcessTemplateSchema.parse(args || {});
      let savedTo: string | undefined;
      if (parsed.outputPath) {
        const outResolved = path.resolve(parsed.outputPath);
        fs.mkdirSync(path.dirname(outResolved), { recursive: true });
        fs.writeFileSync(outResolved, PRODUCT_PROCESS_TEMPLATE_MD, "utf8");
        savedTo = outResolved;
      }

      let mdToValidate = parsed.markdown;
      if (!mdToValidate && parsed.markdownPath) {
        const resolved = path.resolve(parsed.markdownPath);
        if (!fs.existsSync(resolved)) {
          throw new Error(`No se encontró el archivo Markdown en '${resolved}'.`);
        }
        mdToValidate = fs.readFileSync(resolved, "utf8");
      }

      return {
        templateMarkdown: PRODUCT_PROCESS_TEMPLATE_MD,
        guidedWizardSteps: GUIDED_WIZARD_STEPS,
        ...(savedTo ? { savedTo } : {}),
        ...(mdToValidate ? { validation: parseAndValidateProductMarkdown(mdToValidate) } : {}),
      };
    }

    case "track_get_product_detail": {
      const parsed = GetProductDetailSchema.parse(args || {});
      return await serviceCatalogAdminService.getProductById(parsed.id);
    }

    case "track_create_product": {
      const parsed = CreateProductSchema.parse(args || {});
      let markdown = parsed.processFlowMarkdown;
      if (!markdown && parsed.markdownPath) {
        const resolved = path.resolve(parsed.markdownPath);
        if (!fs.existsSync(resolved)) {
          throw new Error(`No se encontró el archivo Markdown en '${resolved}'.`);
        }
        markdown = fs.readFileSync(resolved, "utf8");
      }

      const validation = markdown ? parseAndValidateProductMarkdown(markdown) : null;
      if (validation && validation.missingSections.length > 0 && !parsed.confirmIncompleteMarkdown && !parsed.dryRun) {
        return {
          status: "REQUIRES_CONFIRMATION",
          requiresConfirmation: true,
          missingSections: validation.missingSections,
          warnings: validation.warnings,
          extractedMetadata: validation.extractedMetadata,
          message:
            "El Markdown no contiene todas las secciones obligatorias de la plantilla oficial. Muestra los faltantes al usuario y, si confirma explícitamente guardar así, reintenta con confirmIncompleteMarkdown: true.",
        };
      }

      const resolvedName =
        parsed.name ||
        validation?.extractedMetadata.productName ||
        validation?.extractedMetadata.title;
      if (!resolvedName) {
        throw new Error("Debe proporcionar el nombre del producto (name) o incluirlo en el Markdown.");
      }

      let targetServiceId = parsed.serviceId;
      const targetServiceName = parsed.serviceName || validation?.extractedMetadata.serviceName;
      if (!targetServiceId && targetServiceName) {
        const services = await catalogService.getServices();
        const q = targetServiceName.toLowerCase().trim();
        const foundServ = services.find((srv) => srv.name?.toLowerCase().includes(q));
        if (foundServ) targetServiceId = foundServ.id;
      }
      if (!targetServiceId) {
        targetServiceId = authManager.getDefaultServiceId();
      }

      const resolvedDescription =
        parsed.description ||
        validation?.extractedMetadata.objective ||
        `Producto ${resolvedName}`;

      const createdProduct = await serviceCatalogAdminService.createProduct(
        {
          name: resolvedName,
          serviceId: targetServiceId,
          description: resolvedDescription,
          processFlowMarkdown: markdown,
          isProposal: parsed.isProposal,
        },
        parsed.dryRun,
      );

      let stagesResult: any[] | undefined;
      let deliverablesResult: any[] | undefined;

      if (parsed.autoCreateStagesAndDeliverables && validation) {
        const productIdForChildren = createdProduct?.id || 0;
        stagesResult = [];
        for (const st of validation.extractedStages) {
          const stRes = await serviceCatalogAdminService.createProcessStage(
            {
              productId: productIdForChildren,
              name: st.name,
              description: st.description,
              order: st.order,
              isActive: true,
              isRepeatable: st.isRepeatable,
            },
            parsed.dryRun,
          );
          stagesResult.push(stRes);
        }

        deliverablesResult = [];
        for (const del of validation.extractedDeliverables) {
          const delRes = await deliverableService.createDeliverable(
            {
              name: del.name,
              requiresReview: del.requiresReview,
              productId: productIdForChildren,
            },
            parsed.dryRun,
          );
          deliverablesResult.push(delRes);
        }
      }

      return {
        product: createdProduct,
        ...(validation
          ? {
              markdownValidation: {
                isValid: validation.isValid,
                missingSections: validation.missingSections,
                warnings: validation.warnings,
                extractedStagesCount: validation.extractedStages.length,
                extractedDeliverablesCount: validation.extractedDeliverables.length,
              },
            }
          : {}),
        ...(stagesResult ? { createdStages: stagesResult } : {}),
        ...(deliverablesResult ? { createdDeliverables: deliverablesResult } : {}),
      };
    }

    case "track_update_product": {
      const parsed = UpdateProductSchema.parse(args || {});
      let markdown = parsed.processFlowMarkdown;
      if (!markdown && parsed.markdownPath) {
        const resolved = path.resolve(parsed.markdownPath);
        if (!fs.existsSync(resolved)) {
          throw new Error(`No se encontró el archivo Markdown en '${resolved}'.`);
        }
        markdown = fs.readFileSync(resolved, "utf8");
      }

      if (markdown) {
        const validation = parseAndValidateProductMarkdown(markdown);
        if (validation.missingSections.length > 0 && !parsed.confirmIncompleteMarkdown && !parsed.dryRun) {
          return {
            status: "REQUIRES_CONFIRMATION",
            requiresConfirmation: true,
            missingSections: validation.missingSections,
            warnings: validation.warnings,
            message:
              "El Markdown no contiene todas las secciones obligatorias de la plantilla oficial. Muestra los faltantes al usuario y confirma con confirmIncompleteMarkdown: true si deseas continuar.",
          };
        }
      }

      let targetServiceId = parsed.serviceId;
      if (!targetServiceId && parsed.serviceName) {
        const services = await catalogService.getServices();
        const q = parsed.serviceName.toLowerCase().trim();
        const foundServ = services.find((srv) => srv.name?.toLowerCase().includes(q));
        if (foundServ) targetServiceId = foundServ.id;
      }

      return await serviceCatalogAdminService.updateProduct(
        parsed.id,
        {
          name: parsed.name,
          serviceId: targetServiceId,
          description: parsed.description,
          processFlowMarkdown: markdown,
          isProposal: parsed.isProposal,
        },
        parsed.dryRun,
      );
    }

    case "track_delete_product": {
      const parsed = DeleteProductSchema.parse(args || {});
      return await serviceCatalogAdminService.deleteProduct(parsed.id, parsed.dryRun);
    }

    case "track_create_process_stage": {
      const parsed = CreateProcessStageSchema.parse(args || {});
      return await serviceCatalogAdminService.createProcessStage(
        {
          productId: parsed.productId,
          name: parsed.name,
          description: parsed.description,
          order: parsed.order,
          isActive: parsed.isActive,
          isRepeatable: parsed.isRepeatable,
        },
        parsed.dryRun,
      );
    }

    case "track_update_process_stage": {
      const parsed = UpdateProcessStageSchema.parse(args || {});
      return await serviceCatalogAdminService.updateProcessStage(
        parsed.id,
        {
          name: parsed.name,
          description: parsed.description,
          order: parsed.order,
          isActive: parsed.isActive,
          isRepeatable: parsed.isRepeatable,
        },
        parsed.dryRun,
      );
    }

    case "track_delete_process_stage": {
      const parsed = DeleteProcessStageSchema.parse(args || {});
      return await serviceCatalogAdminService.deleteProcessStage(parsed.id, parsed.dryRun);
    }

    case "track_get_project_processes": {
      const parsed = GetProjectProcessesSchema.parse(args || {});
      if (parsed.processId) {
        return await projectProcessService.getProjectProcessDetail(parsed.processId);
      }
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;
      return await projectProcessService.getProjectProcesses(targetProjectId);
    }

    case "track_manage_project_process": {
      const parsed = ManageProjectProcessSchema.parse(args || {});
      if (parsed.action === "create") {
        const targetProjectId =
          (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
          env.DEFAULT_PROJECT_ID;
        if (!parsed.productId || !parsed.name) {
          throw new Error("Debe proporcionar productId y name para action='create'.");
        }
        return await projectProcessService.createProjectProcess(
          {
            projectId: targetProjectId,
            productId: parsed.productId,
            name: parsed.name,
            description: parsed.description,
            isActive: parsed.isActive,
          },
          parsed.dryRun,
        );
      }
      if (parsed.action === "update") {
        if (!parsed.processId) throw new Error("Debe proporcionar processId para action='update'.");
        return await projectProcessService.updateProjectProcess(
          parsed.processId,
          { name: parsed.name, description: parsed.description, isActive: parsed.isActive },
          parsed.dryRun,
        );
      }
      if (parsed.action === "delete") {
        if (!parsed.processId) throw new Error("Debe proporcionar processId para action='delete'.");
        return await projectProcessService.deleteProjectProcess(parsed.processId, parsed.dryRun);
      }
      if (parsed.action === "add_stage") {
        if (!parsed.processId || !parsed.name) {
          throw new Error("Debe proporcionar processId y name para action='add_stage'.");
        }
        return await projectProcessService.addStage(
          parsed.processId,
          {
            parentStageId: parsed.parentStageId,
            name: parsed.name,
            description: parsed.description,
            order: parsed.order,
            isActive: parsed.isActive,
          },
          parsed.dryRun,
        );
      }
      if (parsed.action === "update_stage") {
        if (!parsed.stageId) throw new Error("Debe proporcionar stageId para action='update_stage'.");
        return await projectProcessService.updateStage(
          parsed.stageId,
          { name: parsed.name, description: parsed.description, order: parsed.order, isActive: parsed.isActive },
          parsed.dryRun,
        );
      }
      if (!parsed.stageId) throw new Error("Debe proporcionar stageId para action='delete_stage'.");
      return await projectProcessService.deleteStage(parsed.stageId, parsed.dryRun);
    }

    case "track_update_deliverable": {
      const parsed = UpdateDeliverableSchema.parse(args || {});
      return await deliverableService.updateDeliverable(
        parsed.id,
        {
          name: parsed.name,
          requiresReview: parsed.requiresReview,
          productId: parsed.productId,
        },
        parsed.dryRun,
      );
    }

    case "track_delete_deliverable": {
      const parsed = DeleteDeliverableSchema.parse(args || {});
      return await deliverableService.deleteDeliverable(parsed.id, parsed.dryRun);
    }

    default:
      throw new Error(`Herramienta desconocida: '${name}'`);
  }
}
