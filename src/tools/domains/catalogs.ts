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

export const CreateServiceSchema = z.object({
  name: z.string().min(2).describe("Nombre del nuevo servicio institucional."),
  description: z.string().optional().describe("Descripción del servicio."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UpdateServiceSchema = z.object({
  id: z.number().int().describe("ID numérico del servicio a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre del servicio."),
  description: z.string().optional().describe("Nueva descripción del servicio."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteServiceSchema = z.object({
  id: z.number().int().describe("ID numérico del servicio a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteProductSchema = z.object({
  id: z.number().int().describe("ID numérico del producto a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const CreateProcessStageSchema = z.object({
  productId: z.number().int().describe("ID del producto al que pertenece la etapa."),
  name: z.string().min(2).describe("Nombre de la etapa."),
  description: z.string().optional().describe("Descripción técnica de la etapa."),
  order: z.number().int().positive().describe("Orden secuencial de la etapa (1, 2, 3...)."),
  isActive: z.boolean().default(true).describe("Si la etapa está activa."),
  isRepeatable: z.boolean().default(false).describe("Si la etapa puede repetirse en ciclos/retornos."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UpdateProcessStageSchema = z.object({
  id: z.number().int().describe("ID de la etapa a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre."),
  description: z.string().optional().describe("Nueva descripción."),
  order: z.number().int().positive().optional().describe("Nuevo orden."),
  isActive: z.boolean().optional().describe("Estado activo/inactivo."),
  isRepeatable: z.boolean().optional().describe("Si es repetible."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteProcessStageSchema = z.object({
  id: z.number().int().describe("ID de la etapa a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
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
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const GetDeliverablesSchema = z.object({
  productId: z.number().int().optional().describe("Filtro opcional por ID de producto."),
});

export const CreateDeliverableSchema = z.object({
  name: z.string().min(2).describe("Nombre del entregable a registrar."),
  requiresReview: z.boolean().default(false).describe("Indica si el entregable requiere revisión."),
  productId: z.number().int().positive().describe("ID del producto al que pertenece el entregable."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const UpdateDeliverableSchema = z.object({
  id: z.number().int().describe("ID del entregable a actualizar."),
  name: z.string().min(2).optional().describe("Nuevo nombre del entregable."),
  requiresReview: z.boolean().optional().describe("Si requiere revisión."),
  productId: z.number().int().optional().describe("Nuevo ID de producto asociado."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const DeleteDeliverableSchema = z.object({
  id: z.number().int().describe("ID del entregable a eliminar."),
  dryRun: z.boolean().optional().describe(DRY_RUN_DESC),
});

export const catalogsTools: ToolDefinition[] = [
  {
    name: "track_get_catalogs",
    description: "Consulta los catálogos en tiempo real y la fecha actual del servidor (America/Mexico_City). Valores válidos para 'catalog': 'all', 'projects', 'services', 'products', 'sprints', 'responsibles' (para buscar personas) y 'user' (usuario autenticado en sesión). Operación 100% de LECTURA.",
    schema: GetCatalogsSchema,
    handler: async (args: unknown) => {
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
        const tokenExpiration = authManager.getTokenExpirationInfo();
        const session = getCurrentSession();
        const resolvedUsername =
          user?.username ||
          (session ? session.username || "usuario.sesion" : env.AUTH_USERNAME || "usuario.sesion");
        return {
          serverCurrentDate,
          serverCurrentDateTime,
          authenticatedUser: {
            id: authManager.getResponsibleId(),
            fullName: authManager.getResponsibleName(),
            username: resolvedUsername,
            defaultServiceId: authManager.getDefaultServiceId(),
            details: user,
          },
          tokenExpiration,
        };
      }
      const summary = await catalogService.getAllCatalogsSummary();
      const session = getCurrentSession();
      const cachedUser = authManager.getCachedResponsible();
      summary.serverCurrentDate = serverCurrentDate;
      summary.serverCurrentDateTime = serverCurrentDateTime;
      summary.authenticatedUser = {
        id: authManager.getResponsibleId(),
        fullName: authManager.getResponsibleName(),
        username:
          cachedUser?.username ||
          (session ? session.username || "usuario.sesion" : env.AUTH_USERNAME || "usuario.sesion"),
        defaultServiceId: authManager.getDefaultServiceId(),
      };
      summary.tokenExpiration = authManager.getTokenExpirationInfo();
      return summary;
    },
  },
  {
    name: "track_create_service",
    description: "Crea un nuevo servicio institucional (/api/v1/Services). Ejecución real por defecto.",
    schema: CreateServiceSchema,
    handler: async (args: unknown) => {
      const parsed = CreateServiceSchema.parse(args || {});
      return await serviceCatalogAdminService.createService(
        { name: parsed.name, description: parsed.description },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_update_service",
    description: "Actualiza un servicio existente (/api/v1/Services/{id}). Ejecución real por defecto.",
    schema: UpdateServiceSchema,
    handler: async (args: unknown) => {
      const parsed = UpdateServiceSchema.parse(args || {});
      return await serviceCatalogAdminService.updateService(
        parsed.id,
        { name: parsed.name, description: parsed.description },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_delete_service",
    description: "Elimina un servicio por su ID (/api/v1/Services/{id}). Ejecución real por defecto.",
    schema: DeleteServiceSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteServiceSchema.parse(args || {});
      return await serviceCatalogAdminService.deleteService(parsed.id, parsed.dryRun);
    },
  },
  {
    name: "track_get_product_process_template",
    description: "Devuelve la plantilla .md en blanco homologada (PROC-*) lista para llenar y la guía paso a paso (5 bloques) para acompañar al usuario al crear un producto desde cero. También valida un .md existente (por texto o ruta) extrayendo metadatos, pasos (ProcessStages) y entregables (Deliverables). Operación de LECTURA.",
    schema: GetProductProcessTemplateSchema,
    handler: async (args: unknown) => {
      const parsed = GetProductProcessTemplateSchema.parse(args || {});
      let savedTo: string | undefined;
      if (parsed.outputPath) {
        assertLocalFileAccessAllowed("outputPath");
        const outResolved = path.resolve(parsed.outputPath);
        fs.mkdirSync(path.dirname(outResolved), { recursive: true });
        fs.writeFileSync(outResolved, PRODUCT_PROCESS_TEMPLATE_MD, "utf8");
        savedTo = outResolved;
      }

      let mdToValidate = parsed.markdown;
      if (!mdToValidate && parsed.markdownPath) {
        assertLocalFileAccessAllowed("markdownPath");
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
    },
  },
  {
    name: "track_get_product_detail",
    description: "Consulta el detalle completo de un producto incluyendo su processFlowMarkdown (/api/v1/Products/{id}). Operación 100% LECTURA.",
    schema: GetProductDetailSchema,
    handler: async (args: unknown) => {
      const parsed = GetProductDetailSchema.parse(args || {});
      return await serviceCatalogAdminService.getProductById(parsed.id);
    },
  },
  {
    name: "track_create_product",
    description: "Crea un nuevo producto con su plantilla processFlowMarkdown (puede venir por texto o desde un archivo .md en markdownPath). Valida contra la plantilla oficial: si faltan secciones y confirmIncompleteMarkdown es false, detiene el guardado y devuelve los faltantes para pedir confirmación al usuario. Soporta autoCreateStagesAndDeliverables: true para crear en cascada el Producto + ProcessStages + Deliverables extraídos del Markdown. Ejecución real por defecto.",
    schema: CreateProductSchema,
    handler: async (args: unknown) => {
      const parsed = CreateProductSchema.parse(args || {});
      let markdown = parsed.processFlowMarkdown;
      if (!markdown && parsed.markdownPath) {
        assertLocalFileAccessAllowed("markdownPath");
        const resolved = path.resolve(parsed.markdownPath);
        if (!fs.existsSync(resolved)) {
          throw new Error(`No se encontró el archivo Markdown en '${resolved}'.`);
        }
        markdown = fs.readFileSync(resolved, "utf8");
      }

      const validation = markdown ? parseAndValidateProductMarkdown(markdown) : null;
      if (validation && validation.missingSections.length > 0 && !parsed.confirmIncompleteMarkdown && !resolveEffectiveDryRun(parsed.dryRun)) {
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
    },
  },
  {
    name: "track_update_product",
    description: "Actualiza un producto existente y/o su processFlowMarkdown (/api/v1/Products/{id}). Ejecución real por defecto.",
    schema: UpdateProductSchema,
    handler: async (args: unknown) => {
      const parsed = UpdateProductSchema.parse(args || {});
      let markdown = parsed.processFlowMarkdown;
      if (!markdown && parsed.markdownPath) {
        assertLocalFileAccessAllowed("markdownPath");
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
    },
  },
  {
    name: "track_delete_product",
    description: "Elimina un producto por su ID (/api/v1/Products/{id}). Ejecución real por defecto.",
    schema: DeleteProductSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteProductSchema.parse(args || {});
      return await serviceCatalogAdminService.deleteProduct(parsed.id, parsed.dryRun);
    },
  },
  {
    name: "track_create_process_stage",
    description: "Crea una etapa de proceso para un producto (/api/v1/process-stages). Ejecución real por defecto.",
    schema: CreateProcessStageSchema,
    handler: async (args: unknown) => {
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
    },
  },
  {
    name: "track_update_process_stage",
    description: "Actualiza una etapa de proceso existente (/api/v1/process-stages/{id}). Ejecución real por defecto.",
    schema: UpdateProcessStageSchema,
    handler: async (args: unknown) => {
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
    },
  },
  {
    name: "track_delete_process_stage",
    description: "Elimina una etapa de proceso por su ID (/api/v1/process-stages/{id}). Ejecución real por defecto.",
    schema: DeleteProcessStageSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteProcessStageSchema.parse(args || {});
      return await serviceCatalogAdminService.deleteProcessStage(parsed.id, parsed.dryRun);
    },
  },
  {
    name: "track_get_project_processes",
    description: "Consulta los procesos configurados por proyecto o el detalle/etapas resueltas de un ProjectProcess. Operación 100% LECTURA.",
    schema: GetProjectProcessesSchema,
    handler: async (args: unknown) => {
      const parsed = GetProjectProcessesSchema.parse(args || {});
      if (parsed.processId) {
        return await projectProcessService.getProjectProcessDetail(parsed.processId);
      }
      const targetProjectId =
        (await resolveProjectIdOptional(parsed.projectId, parsed.projectName)) ||
        env.DEFAULT_PROJECT_ID;
      return await projectProcessService.getProjectProcesses(targetProjectId);
    },
  },
  {
    name: "track_manage_project_process",
    description: "Gestiona procesos específicos por proyecto y sus etapas (create, update, delete, add_stage, update_stage, delete_stage). Ejecución real por defecto.",
    schema: ManageProjectProcessSchema,
    handler: async (args: unknown) => {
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
    },
  },
  {
    name: "track_get_deliverables",
    description: "Lista los entregables registrados en el sistema (/api/v1/Deliverables), con filtro opcional por productId. Operación 100% LECTURA.",
    schema: GetDeliverablesSchema,
    handler: async (args: unknown) => {
      const parsed = GetDeliverablesSchema.parse(args || {});
      return await deliverableService.getDeliverables(parsed.productId);
    },
  },
  {
    name: "track_create_deliverable",
    description: "Registra un nuevo entregable asociado a un producto (/api/v1/Deliverables). Ejecución real por defecto.",
    schema: CreateDeliverableSchema,
    handler: async (args: unknown) => {
      const parsed = CreateDeliverableSchema.parse(args || {});
      return await deliverableService.createDeliverable(
        {
          name: parsed.name,
          requiresReview: parsed.requiresReview,
          productId: parsed.productId,
        },
        parsed.dryRun,
      );
    },
  },
  {
    name: "track_update_deliverable",
    description: "Actualiza un entregable existente (/api/v1/Deliverables/{id}). Ejecución real por defecto.",
    schema: UpdateDeliverableSchema,
    handler: async (args: unknown) => {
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
    },
  },
  {
    name: "track_delete_deliverable",
    description: "Elimina un entregable por su ID (/api/v1/Deliverables/{id}). Ejecución real por defecto.",
    schema: DeleteDeliverableSchema,
    handler: async (args: unknown) => {
      const parsed = DeleteDeliverableSchema.parse(args || {});
      return await deliverableService.deleteDeliverable(parsed.id, parsed.dryRun);
    },
  }
];
