-- Phase 2: Row Level Security (RLS) helpers and policies
-- Helper functions live in the private schema (not exposed as RPC endpoints)
-- and use SECURITY DEFINER + locked search_path to avoid RLS recursion.

revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
  from public.employees e
  where e.auth_user_id = auth.uid()
  limit 1;
$$;

create or replace function private.current_role_code()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.code
  from public.employees e
  join public.roles r on r.id = e.role_id
  where e.auth_user_id = auth.uid()
    and e.employment_status <> 'terminated'
  limit 1;
$$;

create or replace function private.is_hr_or_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_role_code() in ('admin', 'hr'), false);
$$;

revoke all on function private.current_employee_id() from public, anon;
revoke all on function private.current_role_code() from public, anon;
revoke all on function private.is_hr_or_admin() from public, anon;

grant execute on function private.current_employee_id() to authenticated;
grant execute on function private.current_role_code() to authenticated;
grant execute on function private.is_hr_or_admin() to authenticated;

-- Enable RLS on every public table
alter table public.departments enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.work_schedules enable row level security;
alter table public.employees enable row level security;
alter table public.biometric_devices enable row level security;
alter table public.attendance_event_logs enable row level security;
alter table public.attendance_records enable row level security;
alter table public.leave_requests enable row level security;
alter table public.holidays enable row level security;
alter table public.audit_logs enable row level security;

-- Reference tables: readable by authenticated users, managed by HR/Admin or migrations
create policy "departments_select_authenticated"
  on public.departments for select
  to authenticated
  using (true);

create policy "departments_manage_hr_admin"
  on public.departments for all
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

create policy "roles_select_authenticated"
  on public.roles for select
  to authenticated
  using (true);

create policy "permissions_select_authenticated"
  on public.permissions for select
  to authenticated
  using (true);

create policy "role_permissions_select_authenticated"
  on public.role_permissions for select
  to authenticated
  using (true);

create policy "work_schedules_select_authenticated"
  on public.work_schedules for select
  to authenticated
  using (true);

create policy "work_schedules_manage_hr_admin"
  on public.work_schedules for all
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

create policy "holidays_select_authenticated"
  on public.holidays for select
  to authenticated
  using (true);

create policy "holidays_manage_hr_admin"
  on public.holidays for all
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

-- Employees: employees read own row; HR/Admin read & manage all
create policy "employees_select_own_or_hr"
  on public.employees for select
  to authenticated
  using (auth_user_id = auth.uid() or private.is_hr_or_admin());

create policy "employees_insert_hr_admin"
  on public.employees for insert
  to authenticated
  with check (private.is_hr_or_admin());

create policy "employees_update_hr_admin"
  on public.employees for update
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

create policy "employees_delete_hr_admin"
  on public.employees for delete
  to authenticated
  using (private.is_hr_or_admin());

-- Biometric devices: HR/Admin only
create policy "biometric_devices_hr_admin_only"
  on public.biometric_devices for all
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

-- Attendance event logs: read own or HR/Admin; writes are strictly server-side (service_role)
create policy "attendance_event_logs_select_own_or_hr"
  on public.attendance_event_logs for select
  to authenticated
  using (
    employee_id = private.current_employee_id()
    or private.is_hr_or_admin()
  );

-- Attendance records: read own or HR/Admin; HR/Admin can insert/update manual corrections
create policy "attendance_records_select_own_or_hr"
  on public.attendance_records for select
  to authenticated
  using (
    employee_id = private.current_employee_id()
    or private.is_hr_or_admin()
  );

create policy "attendance_records_insert_hr_admin"
  on public.attendance_records for insert
  to authenticated
  with check (private.is_hr_or_admin());

create policy "attendance_records_update_hr_admin"
  on public.attendance_records for update
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

-- Leave requests: employees view/create/cancel own; HR/Admin view & review all
create policy "leave_requests_select_own_or_hr"
  on public.leave_requests for select
  to authenticated
  using (
    employee_id = private.current_employee_id()
    or private.is_hr_or_admin()
  );

create policy "leave_requests_insert_own_or_hr"
  on public.leave_requests for insert
  to authenticated
  with check (
    (
      employee_id = private.current_employee_id()
      and status = 'pending'
    )
    or private.is_hr_or_admin()
  );

create policy "leave_requests_cancel_own_pending"
  on public.leave_requests for update
  to authenticated
  using (
    employee_id = private.current_employee_id()
    and status = 'pending'
  )
  with check (
    employee_id = private.current_employee_id()
    and status = 'cancelled'
  );

create policy "leave_requests_update_hr_admin"
  on public.leave_requests for update
  to authenticated
  using (private.is_hr_or_admin())
  with check (private.is_hr_or_admin());

-- Audit logs: HR/Admin read-only; writes strictly server-side (service_role)
create policy "audit_logs_select_hr_admin"
  on public.audit_logs for select
  to authenticated
  using (private.is_hr_or_admin());
