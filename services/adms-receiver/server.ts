import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { AdmsIngestionService } from "../../src/server/biometric/ingestion-service";
import { SupabaseBiometricRepository } from "../../src/server/biometric/supabase-repository";
import type { AdmsLogger } from "../../src/server/biometric/types";
import type { Database } from "../../src/types/database";
import { createAdmsHttpHandler } from "./http-handler";

function loadLocalEnvIfPresent(): void {
  const envPath = resolve(process.cwd(), ".env.local");
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envPath);
  }
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function createConsoleLogger(): AdmsLogger {
  const format = (
    level: string,
    message: string,
    meta?: Record<string, unknown>
  ) =>
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      service: "adms-receiver",
      message,
      ...(meta ?? {}),
    });

  return {
    info: (message, meta) => console.log(format("info", message, meta)),
    warn: (message, meta) => console.warn(format("warn", message, meta)),
    error: (message, meta) => console.error(format("error", message, meta)),
  };
}

function main(): void {
  loadLocalEnvIfPresent();

  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const host = process.env.ADMS_HOST?.trim() || "0.0.0.0";
  const port = Number(process.env.ADMS_PORT?.trim() || "4001");
  const sharedSecret = process.env.ADMS_SHARED_SECRET?.trim() || undefined;
  const logRequests = process.env.ADMS_LOG_REQUESTS === "true";

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ADMS_PORT: ${process.env.ADMS_PORT}`);
  }

  const logger = createConsoleLogger();
  const supabase = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const repository = new SupabaseBiometricRepository(supabase);
  const service = new AdmsIngestionService(repository, logger);
  const handler = createAdmsHttpHandler({
    service,
    logger,
    sharedSecret,
    logRequests,
  });

  const server = createServer((req, res) => {
    void handler(req, res).catch((err) => {
      logger.error("Unhandled ADMS receiver error", {
        error: err instanceof Error ? err.message : "Unknown error",
      });
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end("ERROR: INTERNAL SERVER ERROR");
      }
    });
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;

  server.listen(port, host, () => {
    logger.info("ADMS receiver listening", {
      host,
      port,
      proxyAuthEnabled: Boolean(sharedSecret),
      requestLogging: logRequests,
    });
  });

  const shutdown = (signal: string) => {
    logger.info("Shutting down ADMS receiver", { signal });
    server.close(() => process.exit(0));
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
