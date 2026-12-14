-- Phase 2: Idempotent reference data (safe for both development and production)

insert into public.roles (code, name, description)
values
  ('admin', 'Administrator', 'Full access to HRMS configuration, devices, employees, and attendance'),
  ('hr', 'HR Manager', 'Manage employees, attendance corrections, leaves, and holidays'),
  ('employee', 'Employee', 'View own profile, attendance records, and submit leave requests')
on conflict (code) do update
set name = excluded.name,
    description = excluded.description;

insert into public.permissions (code, description)
values
  ('employees:read', 'View employee directory'),
  ('employees:write', 'Create and update employee profiles'),
  ('attendance:read_own', 'View own attendance logs and daily records'),
  ('attendance:read_all', 'View all employee attendance logs and daily records'),
  ('attendance:write', 'Create or adjust daily attendance records'),
  ('devices:read', 'View biometric device status'),
  ('devices:write', 'Register and configure biometric devices'),
  ('leaves:request', 'Submit and cancel own leave requests'),
  ('leaves:approve', 'Approve or reject employee leave requests'),
  ('audit:read', 'View audit and ingestion logs')
on conflict (code) do update
set description = excluded.description;

-- Map roles to permissions
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on (
  r.code = 'admin'
  or (r.code = 'hr' and p.code in (
    'employees:read', 'employees:write',
    'attendance:read_own', 'attendance:read_all', 'attendance:write',
    'devices:read', 'devices:write',
    'leaves:request', 'leaves:approve',
    'audit:read'
  ))
  or (r.code = 'employee' and p.code in (
    'attendance:read_own',
    'leaves:request'
  ))
)
on conflict (role_id, permission_id) do nothing;

-- Default office shift in Asia/Kolkata
insert into public.work_schedules (name, timezone, start_time, end_time, grace_minutes, working_days, is_default)
values
  ('Standard Day Shift (IST)', 'Asia/Kolkata', '09:30:00', '18:30:00', 15, '{1,2,3,4,5,6}', true)
on conflict (name) do nothing;
