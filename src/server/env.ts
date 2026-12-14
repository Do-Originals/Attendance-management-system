import "server-only";

import { getPublicEnv } from "@/lib/env";

function requireServerEnv(value: string | undefined, name: string): string {
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required server environment variable: ${name}`);
  }
  return value.trim();
}

/**
 * Returns server-only environment configuration including the Supabase
 * service-role key. Never import this module in Client Components.
 */
export function getServerEnv() {
  const publicEnv = getPublicEnv();

  return {
    ...publicEnv,
    supabaseServiceRoleKey: requireServerEnv(
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      "SUPABASE_SERVICE_ROLE_KEY"
    ),
  };
}
