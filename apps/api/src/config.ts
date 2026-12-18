import dns from "node:dns";
import { isIP } from "node:net";
import dotenv from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env") });

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//, "MONGODB_URI must be a MongoDB connection URI"),
  MONGODB_DB_NAME: z.string().min(1).default("eca_svms"),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must contain at least 32 characters"),
  WEB_ORIGIN: z.string().url().default("http://127.0.0.1:5173"),
  SESSION_HOURS: z.coerce.number().int().min(1).max(24).default(8),
  LOGIN_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  LOGIN_WINDOW_SECONDS: z.coerce.number().int().min(60).default(900),
  LOGIN_BLOCK_SECONDS: z.coerce.number().int().min(60).default(900),
  BOOTSTRAP_ADMIN_EMAIL: z.string().email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
  DNS_SERVERS: z.string().optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
});

const parsed = configSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid server configuration: ${parsed.error.message}`);
}
if (parsed.data.NODE_ENV === "production") {
  if (new URL(parsed.data.WEB_ORIGIN).protocol !== "https:") {
    throw new Error("WEB_ORIGIN must use HTTPS in production");
  }
  if (parsed.data.AUTH_SECRET === "replace-with-at-least-32-random-bytes") {
    throw new Error("Set a unique AUTH_SECRET before starting in production");
  }
  if (
    parsed.data.BOOTSTRAP_ADMIN_PASSWORD ===
    "replace-with-a-unique-password-of-at-least-12-characters"
  ) {
    throw new Error("Replace the example bootstrap password before starting in production");
  }
  if (parsed.data.BOOTSTRAP_ADMIN_EMAIL === "admin@example.org") {
    throw new Error("Replace the example bootstrap email before starting in production");
  }
}

const dnsServers = parsed.data.DNS_SERVERS
  ?.split(",")
  .map((server) => server.trim())
  .filter(Boolean);

if (dnsServers?.some((server) => isIP(server) === 0)) {
  throw new Error("DNS_SERVERS must contain comma-separated IPv4 or IPv6 addresses");
}
if (dnsServers?.length) {
  dns.setServers(dnsServers);
}

export const config = {
  nodeEnv: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  mongoUri: parsed.data.MONGODB_URI,
  mongoDbName: parsed.data.MONGODB_DB_NAME,
  authSecret: parsed.data.AUTH_SECRET,
  webOrigin: parsed.data.WEB_ORIGIN,
  sessionHours: parsed.data.SESSION_HOURS,
  loginAttempts: parsed.data.LOGIN_ATTEMPTS,
  loginWindowSeconds: parsed.data.LOGIN_WINDOW_SECONDS,
  loginBlockSeconds: parsed.data.LOGIN_BLOCK_SECONDS,
  bootstrapAdminEmail: parsed.data.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase(),
  bootstrapAdminPassword: parsed.data.BOOTSTRAP_ADMIN_PASSWORD,
  trustProxy: parsed.data.TRUST_PROXY,
  secureCookies: parsed.data.NODE_ENV === "production",
};
