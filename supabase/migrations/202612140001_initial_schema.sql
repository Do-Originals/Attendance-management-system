-- Phase 2: Core PostgreSQL schema for DO Originals HRMS & Biometric Attendance
-- All timestamptz values are stored in UTC internally.
-- Device wall-clock times (Asia/Kolkata) are converted explicitly on ingestion
-- and attendance_date is always derived in the 'Asia/Kolkata' timezone.

create extension if not exists pgcrypto;

create schema if not exists private;

-- Shared updated_at trigger function
create or replace function private.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Consistent IST calendar date helper
create or replace function public.to_ist_date(ts timestamptz)
returns date
language sql
immutable
strict
as $$
  select (ts at time zone 'Asia/Kolkata')::date;
$$;

-- 1. Departments
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text unique not null,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_departments_updated_at
  before update on public.departments
  for each row execute function private.set_updated_at();

-- 2. Roles & Permissions (RBAC)
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check (code in ('admin', 'hr', 'employee')),
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  description text,
  created_at timestamptz not null default now()
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (role_id, permission_id)
);

-- 3. Work Schedules
create table public.work_schedules (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  timezone text not null default 'Asia/Kolkata',
  start_time time not null,
  end_time time not null,
  grace_minutes integer not null default 15 check (grace_minutes >= 0 and grace_minutes <= 180),
  -- ISO weekday numbers: 1 = Monday .. 7 = Sunday
  working_days smallint[] not null default '{1,2,3,4,5,6}',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index uq_work_schedules_single_default
  on public.work_schedules (is_default)
  where is_default = true;

create trigger trg_work_schedules_updated_at
  before update on public.work_schedules
  for each row execute function private.set_updated_at();

-- 4. Employees
create table public.employees (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  employee_code text unique not null,
  full_name text not null,
  work_email text unique,
  phone_number text,
  department_id uuid references public.departments(id) on delete set null,
  role_id uuid not null references public.roles(id) on delete restrict,
  work_schedule_id uuid references public.work_schedules(id) on delete set null,
  designation text,
  joining_date date,
  employment_status text not null default 'active'
    check (employment_status in ('active', 'inactive', 'on_leave', 'terminated')),
  biometric_user_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_employees_department_id on public.employees (department_id);
create index idx_employees_role_id on public.employees (role_id);
create index idx_employees_status on public.employees (employment_status);

create trigger trg_employees_updated_at
  before update on public.employees
  for each row execute function private.set_updated_at();

-- 5. Biometric Devices
create table public.biometric_devices (
  id uuid primary key default gen_random_uuid(),
  serial_number text unique not null,
  name text not null,
  brand text not null default 'eSSL',
  model text not null default 'MB160',
  location text,
  timezone text not null default 'Asia/Kolkata',
  protocol_mode text not null default 'ADMS',
  firmware_version text,
  is_active boolean not null default true,
  last_seen_at timestamptz,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_biometric_devices_updated_at
  before update on public.biometric_devices
  for each row execute function private.set_updated_at();

-- 6. Attendance Event Logs (immutable punch ingestion log; zero biometric templates/images)
create table public.attendance_event_logs (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.biometric_devices(id) on delete restrict,
  employee_id uuid references public.employees(id) on delete set null,
  device_user_id text not null,
  device_event_id text,
  punched_at timestamptz not null,
  device_local_timestamp text,
  device_timezone text not null default 'Asia/Kolkata',
  punch_type text not null default 'unknown'
    check (punch_type in ('check_in', 'check_out', 'break_out', 'break_in', 'overtime_in', 'overtime_out', 'unknown')),
  verify_mode text,
  source text not null default 'biometric_adms'
    check (source in ('biometric_adms', 'manual_hr', 'system_import')),
  mapping_status text not null default 'matched'
    check (mapping_status in ('matched', 'unmapped_employee')),
  dedup_key text not null,
  raw_payload jsonb,
  created_at timestamptz not null default now(),

  constraint uq_attendance_event_logs_dedup_key unique (dedup_key),
  constraint uq_attendance_event_logs_device_user_time unique (device_id, device_user_id, punched_at),
  constraint chk_no_biometric_media_keys check (
    raw_payload is null
    or not (
      raw_payload ?| array[
        'template',
        'fingerprint',
        'biometric_image',
        'face_template',
        'photo',
        'tmp',
        'pic'
      ]
    )
  )
);

create unique index uq_attendance_event_logs_device_event
  on public.attendance_event_logs (device_id, device_event_id)
  where device_event_id is not null;

create index idx_attendance_event_logs_employee_punched
  on public.attendance_event_logs (employee_id, punched_at desc);

create index idx_attendance_event_logs_punched_at
  on public.attendance_event_logs (punched_at desc);

create index idx_attendance_event_logs_unmapped
  on public.attendance_event_logs (device_user_id)
  where mapping_status = 'unmapped_employee';

-- 7. Attendance Records (daily normalized attendance per employee per Asia/Kolkata date)
create table public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  attendance_date date not null,
  first_check_in timestamptz,
  last_check_out timestamptz,
  total_punches integer not null default 0 check (total_punches >= 0),
  worked_minutes integer not null default 0 check (worked_minutes >= 0),
  status text not null default 'present'
    check (status in ('present', 'half_day', 'absent', 'on_leave', 'holiday', 'weekend', 'incomplete')),
  is_late boolean not null default false,
  late_minutes integer not null default 0 check (late_minutes >= 0),
  source text not null default 'biometric_adms'
    check (source in ('biometric_adms', 'manual_hr', 'leave_system', 'holiday_system')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint uq_attendance_records_employee_date unique (employee_id, attendance_date)
);

create index idx_attendance_records_date
  on public.attendance_records (attendance_date desc);

create index idx_attendance_records_status_date
  on public.attendance_records (status, attendance_date desc);

create trigger trg_attendance_records_updated_at
  before update on public.attendance_records
  for each row execute function private.set_updated_at();

-- 8. Leave Requests
create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  leave_type text not null check (leave_type in ('casual', 'sick', 'earned', 'unpaid', 'other')),
  start_date date not null,
  end_date date not null,
  total_days numeric(4,1) not null check (total_days > 0),
  reason text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by uuid references public.employees(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint chk_leave_date_range check (end_date >= start_date)
);

create index idx_leave_requests_employee_dates
  on public.leave_requests (employee_id, start_date desc);

create index idx_leave_requests_status
  on public.leave_requests (status);

create trigger trg_leave_requests_updated_at
  before update on public.leave_requests
  for each row execute function private.set_updated_at();

-- 9. Holidays
create table public.holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date unique not null,
  name text not null,
  holiday_type text not null default 'public' check (holiday_type in ('public', 'company', 'optional')),
  is_recurring boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_holidays_updated_at
  before update on public.holidays
  for each row execute function private.set_updated_at();

-- 10. Audit Logs (HR actions & sanitized biometric receiver diagnostics)
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_employee_id uuid references public.employees(id) on delete set null,
  actor_auth_user_id uuid,
  actor_type text not null check (actor_type in ('user', 'biometric_receiver', 'system')),
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index idx_audit_logs_created_at on public.audit_logs (created_at desc);
create index idx_audit_logs_entity on public.audit_logs (entity_type, entity_id);
