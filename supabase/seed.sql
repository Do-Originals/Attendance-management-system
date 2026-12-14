-- DEVELOPMENT-ONLY SEED DATA
-- Uses strictly synthetic test records (.test emails, generic names).
-- NEVER run this file against production or store real employee personal data here.

insert into public.departments (code, name, description)
values
  ('OPS', 'Operations', 'Studio operations and fulfillment'),
  ('DESIGN', 'Design', 'Product and creative design')
on conflict (code) do nothing;

insert into public.biometric_devices (serial_number, name, brand, model, location, timezone, protocol_mode, is_active)
values
  ('DEMO-MB160-0001', 'Test Office Entrance', 'eSSL', 'MB160', 'Main Door (Dev)', 'Asia/Kolkata', 'ADMS', true)
on conflict (serial_number) do nothing;

with role_emp as (
  select id from public.roles where code = 'employee' limit 1
),
role_admin as (
  select id from public.roles where code = 'admin' limit 1
),
dept_ops as (
  select id from public.departments where code = 'OPS' limit 1
),
dept_design as (
  select id from public.departments where code = 'DESIGN' limit 1
),
default_sched as (
  select id from public.work_schedules where is_default = true limit 1
)
insert into public.employees (
  employee_code,
  full_name,
  work_email,
  department_id,
  role_id,
  work_schedule_id,
  designation,
  joining_date,
  employment_status,
  biometric_user_id
)
values
  ('DO-TEST-001', 'Test User 01', 'test01@dooriginals.test', (select id from dept_ops), (select id from role_admin), (select id from default_sched), 'Operations Lead', '2025-01-10', 'active', '101'),
  ('DO-TEST-002', 'Test User 02', 'test02@dooriginals.test', (select id from dept_ops), (select id from role_emp), (select id from default_sched), 'Associate', '2025-02-01', 'active', '102'),
  ('DO-TEST-003', 'Test User 03', 'test03@dooriginals.test', (select id from dept_ops), (select id from role_emp), (select id from default_sched), 'Associate', '2025-03-15', 'active', '103'),
  ('DO-TEST-004', 'Test User 04', 'test04@dooriginals.test', (select id from dept_design), (select id from role_emp), (select id from default_sched), 'Designer', '2025-04-01', 'active', '104'),
  ('DO-TEST-005', 'Test User 05', 'test05@dooriginals.test', (select id from dept_design), (select id from role_emp), (select id from default_sched), 'Designer', '2025-05-12', 'active', '105'),
  ('DO-TEST-006', 'Test User 06', 'test06@dooriginals.test', (select id from dept_ops), (select id from role_emp), (select id from default_sched), 'Coordinator', '2025-06-20', 'active', '106')
on conflict (employee_code) do nothing;

-- Synthetic punch events in Asia/Kolkata (+05:30)
insert into public.attendance_event_logs (
  device_id,
  employee_id,
  device_user_id,
  punched_at,
  device_local_timestamp,
  device_timezone,
  punch_type,
  verify_mode,
  source,
  mapping_status,
  dedup_key,
  raw_payload
)
select
  d.id,
  e.id,
  e.biometric_user_id,
  '2026-12-14 09:28:00+05:30'::timestamptz,
  '2026-12-14 09:28:00',
  'Asia/Kolkata',
  'check_in',
  'fingerprint',
  'system_import',
  'matched',
  d.id::text || ':101:2026-12-14T03:58:00.000Z',
  '{"seeded": true}'::jsonb
from public.biometric_devices d
join public.employees e on e.employee_code = 'DO-TEST-001'
where d.serial_number = 'DEMO-MB160-0001'
on conflict (dedup_key) do nothing;

insert into public.attendance_records (
  employee_id,
  attendance_date,
  first_check_in,
  total_punches,
  worked_minutes,
  status,
  is_late,
  late_minutes,
  source
)
select
  e.id,
  public.to_ist_date('2026-12-14 09:28:00+05:30'::timestamptz),
  '2026-12-14 09:28:00+05:30'::timestamptz,
  1,
  0,
  'incomplete',
  false,
  0,
  'system_import'
from public.employees e
where e.employee_code = 'DO-TEST-001'
on conflict (employee_id, attendance_date) do nothing;
