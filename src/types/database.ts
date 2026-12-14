export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type RoleCode = "admin" | "hr" | "employee";

export type EmploymentStatus =
  | "active"
  | "inactive"
  | "on_leave"
  | "terminated";

export type PunchType =
  | "check_in"
  | "check_out"
  | "break_out"
  | "break_in"
  | "overtime_in"
  | "overtime_out"
  | "unknown";

export type AttendanceEventSource =
  | "biometric_adms"
  | "manual_hr"
  | "system_import";

export type MappingStatus = "matched" | "unmapped_employee";

export type AttendanceRecordStatus =
  | "present"
  | "half_day"
  | "absent"
  | "on_leave"
  | "holiday"
  | "weekend"
  | "incomplete";

export type AttendanceRecordSource =
  | "biometric_adms"
  | "manual_hr"
  | "leave_system"
  | "holiday_system";

export type LeaveType = "casual" | "sick" | "earned" | "unpaid" | "other";

export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export type HolidayType = "public" | "company" | "optional";

export type AuditActorType = "user" | "biometric_receiver" | "system";

export type Database = {
  public: {
    Tables: {
      departments: {
        Row: {
          id: string;
          code: string;
          name: string;
          description: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          name: string;
          description?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          code?: string;
          name?: string;
          description?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      roles: {
        Row: {
          id: string;
          code: RoleCode;
          name: string;
          description: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          code: RoleCode;
          name: string;
          description?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          code?: RoleCode;
          name?: string;
          description?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      permissions: {
        Row: {
          id: string;
          code: string;
          description: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          description?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          code?: string;
          description?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      role_permissions: {
        Row: {
          role_id: string;
          permission_id: string;
          created_at: string;
        };
        Insert: {
          role_id: string;
          permission_id: string;
          created_at?: string;
        };
        Update: {
          role_id?: string;
          permission_id?: string;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "role_permissions_role_id_fkey";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "role_permissions_permission_id_fkey";
            columns: ["permission_id"];
            isOneToOne: false;
            referencedRelation: "permissions";
            referencedColumns: ["id"];
          },
        ];
      };
      work_schedules: {
        Row: {
          id: string;
          name: string;
          timezone: string;
          start_time: string;
          end_time: string;
          grace_minutes: number;
          working_days: number[];
          is_default: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          timezone?: string;
          start_time: string;
          end_time: string;
          grace_minutes?: number;
          working_days?: number[];
          is_default?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          timezone?: string;
          start_time?: string;
          end_time?: string;
          grace_minutes?: number;
          working_days?: number[];
          is_default?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      employees: {
        Row: {
          id: string;
          auth_user_id: string | null;
          employee_code: string;
          full_name: string;
          work_email: string | null;
          phone_number: string | null;
          department_id: string | null;
          role_id: string;
          work_schedule_id: string | null;
          designation: string | null;
          joining_date: string | null;
          employment_status: EmploymentStatus;
          biometric_user_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          auth_user_id?: string | null;
          employee_code: string;
          full_name: string;
          work_email?: string | null;
          phone_number?: string | null;
          department_id?: string | null;
          role_id: string;
          work_schedule_id?: string | null;
          designation?: string | null;
          joining_date?: string | null;
          employment_status?: EmploymentStatus;
          biometric_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          auth_user_id?: string | null;
          employee_code?: string;
          full_name?: string;
          work_email?: string | null;
          phone_number?: string | null;
          department_id?: string | null;
          role_id?: string;
          work_schedule_id?: string | null;
          designation?: string | null;
          joining_date?: string | null;
          employment_status?: EmploymentStatus;
          biometric_user_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "employees_department_id_fkey";
            columns: ["department_id"];
            isOneToOne: false;
            referencedRelation: "departments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_role_id_fkey";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "roles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "employees_work_schedule_id_fkey";
            columns: ["work_schedule_id"];
            isOneToOne: false;
            referencedRelation: "work_schedules";
            referencedColumns: ["id"];
          },
        ];
      };
      biometric_devices: {
        Row: {
          id: string;
          serial_number: string;
          name: string;
          brand: string;
          model: string;
          location: string | null;
          timezone: string;
          protocol_mode: string;
          firmware_version: string | null;
          is_active: boolean;
          last_seen_at: string | null;
          last_sync_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          serial_number: string;
          name: string;
          brand?: string;
          model?: string;
          location?: string | null;
          timezone?: string;
          protocol_mode?: string;
          firmware_version?: string | null;
          is_active?: boolean;
          last_seen_at?: string | null;
          last_sync_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          serial_number?: string;
          name?: string;
          brand?: string;
          model?: string;
          location?: string | null;
          timezone?: string;
          protocol_mode?: string;
          firmware_version?: string | null;
          is_active?: boolean;
          last_seen_at?: string | null;
          last_sync_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      attendance_event_logs: {
        Row: {
          id: string;
          device_id: string;
          employee_id: string | null;
          device_user_id: string;
          device_event_id: string | null;
          punched_at: string;
          device_local_timestamp: string | null;
          device_timezone: string;
          punch_type: PunchType;
          verify_mode: string | null;
          source: AttendanceEventSource;
          mapping_status: MappingStatus;
          dedup_key: string;
          raw_payload: Json | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          device_id: string;
          employee_id?: string | null;
          device_user_id: string;
          device_event_id?: string | null;
          punched_at: string;
          device_local_timestamp?: string | null;
          device_timezone?: string;
          punch_type?: PunchType;
          verify_mode?: string | null;
          source?: AttendanceEventSource;
          mapping_status?: MappingStatus;
          dedup_key: string;
          raw_payload?: Json | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          device_id?: string;
          employee_id?: string | null;
          device_user_id?: string;
          device_event_id?: string | null;
          punched_at?: string;
          device_local_timestamp?: string | null;
          device_timezone?: string;
          punch_type?: PunchType;
          verify_mode?: string | null;
          source?: AttendanceEventSource;
          mapping_status?: MappingStatus;
          dedup_key?: string;
          raw_payload?: Json | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_event_logs_device_id_fkey";
            columns: ["device_id"];
            isOneToOne: false;
            referencedRelation: "biometric_devices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "attendance_event_logs_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      attendance_records: {
        Row: {
          id: string;
          employee_id: string;
          attendance_date: string;
          first_check_in: string | null;
          last_check_out: string | null;
          total_punches: number;
          worked_minutes: number;
          status: AttendanceRecordStatus;
          is_late: boolean;
          late_minutes: number;
          source: AttendanceRecordSource;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          attendance_date: string;
          first_check_in?: string | null;
          last_check_out?: string | null;
          total_punches?: number;
          worked_minutes?: number;
          status?: AttendanceRecordStatus;
          is_late?: boolean;
          late_minutes?: number;
          source?: AttendanceRecordSource;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          employee_id?: string;
          attendance_date?: string;
          first_check_in?: string | null;
          last_check_out?: string | null;
          total_punches?: number;
          worked_minutes?: number;
          status?: AttendanceRecordStatus;
          is_late?: boolean;
          late_minutes?: number;
          source?: AttendanceRecordSource;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "attendance_records_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      leave_requests: {
        Row: {
          id: string;
          employee_id: string;
          leave_type: LeaveType;
          start_date: string;
          end_date: string;
          total_days: number;
          reason: string | null;
          status: LeaveStatus;
          reviewed_by: string | null;
          reviewed_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          employee_id: string;
          leave_type: LeaveType;
          start_date: string;
          end_date: string;
          total_days: number;
          reason?: string | null;
          status?: LeaveStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          employee_id?: string;
          leave_type?: LeaveType;
          start_date?: string;
          end_date?: string;
          total_days?: number;
          reason?: string | null;
          status?: LeaveStatus;
          reviewed_by?: string | null;
          reviewed_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "leave_requests_employee_id_fkey";
            columns: ["employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "leave_requests_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
      holidays: {
        Row: {
          id: string;
          holiday_date: string;
          name: string;
          holiday_type: HolidayType;
          is_recurring: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          holiday_date: string;
          name: string;
          holiday_type?: HolidayType;
          is_recurring?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          holiday_date?: string;
          name?: string;
          holiday_type?: HolidayType;
          is_recurring?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          actor_employee_id: string | null;
          actor_auth_user_id: string | null;
          actor_type: AuditActorType;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_employee_id?: string | null;
          actor_auth_user_id?: string | null;
          actor_type: AuditActorType;
          action: string;
          entity_type: string;
          entity_id?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          actor_employee_id?: string | null;
          actor_auth_user_id?: string | null;
          actor_type?: AuditActorType;
          action?: string;
          entity_type?: string;
          entity_id?: string | null;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_employee_id_fkey";
            columns: ["actor_employee_id"];
            isOneToOne: false;
            referencedRelation: "employees";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      to_ist_date: {
        Args: {
          ts: string;
        };
        Returns: string;
      };
    };
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];

export type TablesInsert<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Insert"];

export type TablesUpdate<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];
