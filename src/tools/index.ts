import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { ToolDefinition } from "./types.js";
import { sprintsTools } from "./domains/sprints.js";
import { activitiesTools } from "./domains/activities.js";
import { stagesTools } from "./domains/stages.js";
import { meetingsTools } from "./domains/meetings.js";
import { reportsTools } from "./domains/reports.js";
import { catalogsTools } from "./domains/catalogs.js";
import { collaborationTools } from "./domains/collaboration.js";
import { appIssuesTools } from "./domains/app-issues.js";
import { sspticTools } from "./domains/ssptic.js";

const ALL_TOOLS: ToolDefinition[] = [
  ...sprintsTools,
  ...activitiesTools,
  ...stagesTools,
  ...meetingsTools,
  ...reportsTools,
  ...catalogsTools,
  ...collaborationTools,
  ...appIssuesTools,
  ...sspticTools,
];

const TOOL_REGISTRY = new Map<string, ToolDefinition>(
  ALL_TOOLS.map((tool) => [tool.name, tool]),
);

function toJsonSchemaClean(schema: z.ZodTypeAny) {
  const json = zodToJsonSchema(schema, { target: "jsonSchema7" }) as any;
  delete json.$schema;
  return json;
}

export function getToolDefinitions() {
  return ALL_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: toJsonSchemaClean(tool.schema),
  }));
}

export async function handleToolCall(
  name: string,
  args: unknown,
): Promise<any> {
  const tool = TOOL_REGISTRY.get(name);
  if (!tool) {
    throw new Error(`Herramienta desconocida: '${name}'`);
  }
  return await tool.handler(args);
}
