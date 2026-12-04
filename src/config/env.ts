import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3333),
  HOST: z.string().default("::"),
  MCP_TRANSPORT: z.enum(["stdio", "sse", "both"]).default("both"),
  API_BASE_URL: z.string().url().default("http://10.200.1.25:5100"),
  API_FALLBACK_URL: z.string().url().default("https://10.200.1.25:5443"),
  API_REJECT_UNAUTHORIZED: z
    .string()
    .default("false")
    .transform((val) => val === "true"),
  API_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  DRY_RUN_MODE: z
    .string()
    .default("false")
    .transform((val) => val.toLowerCase() === "true"),
  ACTIVITY_TRACKING_TOKEN: z.string().default(""),
  MCP_TOKEN_TEMPORAL: z.string().default(""),
  AUTH_USERNAME: z.string().default(""),
  AUTH_PASSWORD: z.string().default(""),
  DEFAULT_RESPONSIBLE_ID: z.coerce.number().int().nonnegative().default(0),
  DEFAULT_RESPONSIBLE_NAME: z.string().default("Usuario Institucional"),
  DEFAULT_PROJECT_ID: z.coerce.number().int().positive().default(11),
  DEFAULT_SERVICE_ID: z.coerce.number().int().positive().default(4),
});

export const env = envSchema.parse(process.env);
export type Env = z.infer<typeof envSchema>;
