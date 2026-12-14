# DO Originals HRMS — Supabase Database Foundation

## 1. Environment Variables

Copy `.env.example` to `.env.local` (never commit `.env.local` or any file with real secrets):

| Variable | Scope | Purpose |
|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Public (`client` + `server`) | Base URL of the HRMS dashboard (`http://localhost:3000` locally, `https://app.dooriginals.com` in production) |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (`client` + `server`) | Supabase project URL (`https://<project-ref>.supabase.co`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (`client` + `server`) | Supabase public anon/publishable key; safe for browser use because all access is governed by Row Level Security (RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-only** | Privileged key that bypasses RLS. Must **never** be prefixed with `NEXT_PUBLIC_` or imported into Client Components (`src/server/env.ts` and `src/server/supabase/admin.ts` enforce `import "server-only"`) |

### Which Operations Use `SUPABASE_SERVICE_ROLE_KEY` vs. User Session (`anon` + cookies)
- **User Session (`createSupabaseServerClient` / `createSupabaseBrowserClient`) — governed by RLS:**
  - Employee login/logout and profile viewing
  - Employee viewing their own attendance logs, daily summaries, and leave requests
  - HR/Admin managing employees, devices, schedules, holidays, leave approvals, and manual attendance corrections
- **Service Role (`createSupabaseAdminClient`) — server-only, bypasses RLS:**
  - Biometric receiver ingesting validated device punches into `attendance_event_logs` and updating `biometric_devices.last_seen_at` / `last_sync_at` (devices do not have Supabase user JWTs)
  - Automated server-side daily rollup updates to `attendance_records`
  - Writing immutable security/ingestion telemetry to `audit_logs`
  - Server-side Auth user invitation/linking to `employees.auth_user_id`

---

## 2. Timezone Handling (`Asia/Kolkata`)

- All `timestamptz` columns (`punched_at`, `first_check_in`, `last_check_out`, `created_at`, `updated_at`) are stored in **UTC** internally by PostgreSQL.
- Biometric terminals in the office transmit local wall-clock timestamps without an explicit offset. During ingestion, device timestamps are parsed using the device's configured timezone (`Asia/Kolkata`, `+05:30`), storing both:
  - `punched_at` (`timestamptz` instant)
  - `device_local_timestamp` (`text`) + `device_timezone` (`Asia/Kolkata`) for audit clarity
- Daily `attendance_records.attendance_date` is always computed in **`Asia/Kolkata`** via `public.to_ist_date(punched_at)` so early-morning punches (`00:00–05:29 IST`) never shift to the previous UTC date.

---

## 3. Applying Migrations

### Option A — Supabase Dashboard SQL Editor (No CLI required)
Run the migration files **in exact order** inside **Supabase Dashboard → SQL Editor**:
1. `supabase/migrations/202612140001_initial_schema.sql`
2. `supabase/migrations/202612140002_rls_policies.sql`
3. `supabase/migrations/202612140003_reference_seed.sql`

For **local/development testing only** (never production), also run:
4. `supabase/seed.sql`

### Option B — Supabase CLI
```powershell
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```
*(To apply the development-only synthetic seed manually via SQL Editor or `psql`, execute `supabase/seed.sql` only against your dev project.)*

---

## 4. Database Verification Queries

Run these in the Supabase SQL Editor after applying migrations (and `supabase/seed.sql` in dev):

```sql
-- 1. Confirm all 12 tables exist and have RLS enabled
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;

-- 2. Confirm reference roles, permissions, and default IST schedule
select code, name from public.roles order by code;
select count(*) as permission_count from public.permissions;
select name, timezone, start_time, end_time, grace_minutes from public.work_schedules;

-- 3. Confirm synthetic dev seed (dev database only)
select employee_code, full_name, biometric_user_id, employment_status
from public.employees
order by employee_code;

-- 4. Confirm IST date conversion helper
select public.to_ist_date('2026-12-14 01:00:00+05:30'::timestamptz) as ist_date;
-- Expected: 2026-12-14 (would be 2026-12-13 in UTC)

-- 5. Confirm duplicate attendance event protection (this MUST fail with unique_violation 23505)
insert into public.attendance_event_logs (
  device_id, employee_id, device_user_id, punched_at, dedup_key
)
select
  device_id, employee_id, device_user_id, punched_at, dedup_key
from public.attendance_event_logs
limit 1;
```
