import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import mime from "mime-types";
import { env } from "../config/env.js";
import { catalogService } from "../services/catalog-service.js";
import { getCurrentSession } from "../services/session-context.js";

export const DRY_RUN_DESC =
  "Modo simulación opcional. Si se omite, respeta DRY_RUN_MODE del servidor (por defecto false = ejecución real). Use dryRun: true para simular o dryRun: false para forzar ejecución real.";

export function resolveEffectiveDryRun(dryRun?: boolean): boolean {
  return dryRun !== undefined ? dryRun : env.DRY_RUN_MODE;
}

export function assertLocalFileAccessAllowed(paramName: string): void {
  if (getCurrentSession()) {
    throw new Error(
      `El parámetro '${paramName}' que accede al sistema de archivos local está deshabilitado en modo remoto HTTP/SSE por seguridad. Envía el contenido directamente (Base64 o Markdown).`,
    );
  }
}

export const WorkEntryItemSchema = z.object({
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
    .describe("Fecha del trabajo (YYYY-MM-DD o ISO 8601 de entrada). Se serializa al backend como DateOnly YYYY-MM-DD; si se omite, usa la fecha real actual en America/Mexico_City."),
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

export function resolveScreenshotAttachment(params: {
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
    assertLocalFileAccessAllowed("screenshotPath");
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

export async function resolveProjectIdOptional(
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
