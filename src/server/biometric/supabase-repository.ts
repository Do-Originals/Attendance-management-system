import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../types/database";
import type {
  AttendanceEventInsertInput,
  AuditLogInput,
  BiometricDeviceRecord,
  BiometricRepository,
  DailyEventSummaryRow,
  EmployeeLookupRecord,
  EmployeeScheduleRecord,
  ExistingDailyRecord,
  InsertAttendanceEventResult,
  UpsertDailyAttendanceInput,
} from "./types";

const PG_UNIQUE_VIOLATION = "23505";

type JoinedSchedule = {
  start_time: string;
  end_time: string;
  grace_minutes: number;
  timezone: string;
};

function mapSchedule(
  raw: JoinedSchedule | JoinedSchedule[] | null
): EmployeeScheduleRecord | null {
  const item = Array.isArray(raw) ? raw[0] : raw;
  if (!item) {
    return null;
  }
  return {
    startTime: item.start_time,
    endTime: item.end_time,
    graceMinutes: item.grace_minutes,
    timezone: item.timezone,
  };
}

export class SupabaseBiometricRepository implements BiometricRepository {
  constructor(private readonly client: SupabaseClient<Database>) {}

  async findDeviceBySerial(
    serialNumber: string
  ): Promise<BiometricDeviceRecord | null> {
    const { data, error } = await this.client
      .from("biometric_devices")
      .select("id, serial_number, name, timezone, is_active")
      .eq("serial_number", serialNumber)
      .maybeSingle();

    if (error) {
      throw new Error(`Device lookup failed: ${error.message}`);
    }

    if (!data) {
      return null;
    }

    return {
      id: data.id,
      serialNumber: data.serial_number,
      name: data.name,
      timezone: data.timezone,
      isActive: data.is_active,
    };
  }

  async touchDeviceSeen(
    deviceId: string,
    synced: boolean,
    seenAtIso: string
  ): Promise<void> {
    const updatePayload = synced
      ? { last_seen_at: seenAtIso, last_sync_at: seenAtIso }
      : { last_seen_at: seenAtIso };

    const { error } = await this.client
      .from("biometric_devices")
      .update(updatePayload)
      .eq("id", deviceId);

    if (error) {
      throw new Error(`Device heartbeat update failed: ${error.message}`);
    }
  }

  async findEmployeeByBiometricUserId(
    biometricUserId: string
  ): Promise<EmployeeLookupRecord | null> {
    const { data, error } = await this.client
      .from("employees")
      .select(
        "id, biometric_user_id, employment_status, work_schedules(start_time, end_time, grace_minutes, timezone)"
      )
      .eq("biometric_user_id", biometricUserId)
      .maybeSingle();

    if (error) {
      throw new Error(`Employee lookup failed: ${error.message}`);
    }

    if (!data || !data.biometric_user_id) {
      return null;
    }

    return {
      id: data.id,
      biometricUserId: data.biometric_user_id,
      employmentStatus: data.employment_status,
      schedule: mapSchedule(
        data.work_schedules as JoinedSchedule | JoinedSchedule[] | null
      ),
    };
  }

  async insertAttendanceEvent(
    input: AttendanceEventInsertInput
  ): Promise<InsertAttendanceEventResult> {
    const { error } = await this.client.from("attendance_event_logs").insert({
      device_id: input.deviceId,
      employee_id: input.employeeId,
      device_user_id: input.deviceUserId,
      device_event_id: input.deviceEventId,
      punched_at: input.punchedAt,
      device_local_timestamp: input.deviceLocalTimestamp,
      device_timezone: input.deviceTimezone,
      punch_type: input.punchType,
      verify_mode: input.verifyMode,
      source: "biometric_adms",
      mapping_status: input.mappingStatus,
      dedup_key: input.dedupKey,
      raw_payload: input.rawPayload,
    });

    if (!error) {
      return "inserted";
    }

    if (error.code === PG_UNIQUE_VIOLATION) {
      return "duplicate";
    }

    throw new Error(`Attendance event insert failed: ${error.message}`);
  }

  async listEmployeeEventsForDateRange(
    employeeId: string,
    startIsoInclusive: string,
    endIsoExclusive: string
  ): Promise<DailyEventSummaryRow[]> {
    const { data, error } = await this.client
      .from("attendance_event_logs")
      .select("punched_at")
      .eq("employee_id", employeeId)
      .gte("punched_at", startIsoInclusive)
      .lt("punched_at", endIsoExclusive)
      .order("punched_at", { ascending: true });

    if (error) {
      throw new Error(`Daily event query failed: ${error.message}`);
    }

    return (data ?? []).map((row) => ({ punchedAt: row.punched_at }));
  }

  async findAttendanceRecord(
    employeeId: string,
    attendanceDate: string
  ): Promise<ExistingDailyRecord | null> {
    const { data, error } = await this.client
      .from("attendance_records")
      .select("id, source")
      .eq("employee_id", employeeId)
      .eq("attendance_date", attendanceDate)
      .maybeSingle();

    if (error) {
      throw new Error(`Attendance record lookup failed: ${error.message}`);
    }

    return data ? { id: data.id, source: data.source } : null;
  }

  async upsertDailyAttendanceRecord(
    input: UpsertDailyAttendanceInput
  ): Promise<void> {
    const { error } = await this.client.from("attendance_records").upsert(
      {
        employee_id: input.employeeId,
        attendance_date: input.attendanceDate,
        first_check_in: input.firstCheckIn,
        last_check_out: input.lastCheckOut,
        total_punches: input.totalPunches,
        worked_minutes: input.workedMinutes,
        status: input.status,
        is_late: input.isLate,
        late_minutes: input.lateMinutes,
        source: "biometric_adms",
      },
      { onConflict: "employee_id,attendance_date" }
    );

    if (error) {
      throw new Error(`Daily attendance upsert failed: ${error.message}`);
    }
  }

  async writeAuditLog(input: AuditLogInput): Promise<void> {
    const { error } = await this.client.from("audit_logs").insert({
      actor_type: input.actorType,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId,
      metadata: input.metadata,
    });

    if (error) {
      throw new Error(`Audit log insert failed: ${error.message}`);
    }
  }
}
