import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/server/env";
import type { Database } from "@/types/database";

/**
 * Privileged Supabase client using SUPABASE_SERVICE_ROLE_KEY (bypasses RLS).
 * Use ONLY for trusted server-side workflows (biometric ingestion,
 * system audit logging, and admin user provisioning).
 */
export function createSupabaseAdminClient() {
  const { supabaseUrl, supabaseServiceRoleKey } = getServerEnv();

  return createClient<Database>(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
