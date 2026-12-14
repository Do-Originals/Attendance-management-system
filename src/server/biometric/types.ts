import type {
  AttendanceRecordStatus,
  Json,
  MappingStatus,
  PunchType,
} from "../../types/database";

export type BiometricDeviceRecord = {
  id: string;
  serialNumber: string;
  name: string;
  timezone: string;
  isActive: boolean;
};

export type EmployeeScheduleRecord = {
  startTime: string;
  endTime: string;
  graceMinutes: number;
  timezone: string;
};

export type EmployeeLookupRecord = {
  id: string;
  biometricUserId: string;
  employmentStatus: string;
  schedule: EmployeeScheduleRecord | null;
};

export type ParsedAttendanceEvent = {
  deviceUserId: string;
  deviceLocalTimestamp: string;
  punchedAtIso: string;
  punchType: PunchType;
  verifyMode: string | null;
  deviceEventId: string | null;
  sanitizedPayload: Json;
};

export type AttendanceEventInsertInput = {
  deviceId: string;
  employeeId: string | null;
  deviceUserId: string;
  deviceEventId: string | null;
  punchedAt: string;
  deviceLocalTimestamp: string;
  deviceTimezone: string;
  punchType: PunchType;
  verifyMode: string | null;
  mappingStatus: MappingStatus;
  dedupKey: string;
  rawPayload: Json;
};

export type InsertAttendanceEventResult = "inserted" | "duplicate";

export type DailyEventSummaryRow = {
  punchedAt: string;
};

export type ExistingDailyRecord = {
  id: string;
  source: string;
};

export type UpsertDailyAttendanceInput = {
  employeeId: string;
  attendanceDate: string;
  firstCheckIn: string;
  lastCheckOut: string | null;
  totalPunches: number;
  workedMinutes: number;
  status: AttendanceRecordStatus;
  isLate: boolean;
  lateMinutes: number;
};

export type AuditLogInput = {
  actorType: "biometric_receiver" | "system";
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Json;
};

export interface BiometricRepository {
  findDeviceBySerial(serialNumber: string): Promise<BiometricDeviceRecord | null>;
  touchDeviceSeen(deviceId: string, synced: boolean, seenAtIso: string): Promise<void>;
  findEmployeeByBiometricUserId(
    biometricUserId: string
  ): Promise<EmployeeLookupRecord | null>;
  insertAttendanceEvent(
    input: AttendanceEventInsertInput
  ): Promise<InsertAttendanceEventResult>;
  listEmployeeEventsForDateRange(
    employeeId: string,
    startIsoInclusive: string,
    endIsoExclusive: string
  ): Promise<DailyEventSummaryRow[]>;
  findAttendanceRecord(
    employeeId: string,
    attendanceDate: string
  ): Promise<ExistingDailyRecord | null>;
  upsertDailyAttendanceRecord(input: UpsertDailyAttendanceInput): Promise<void>;
  writeAuditLog(input: AuditLogInput): Promise<void>;
}

export type AdmsLogger = {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
};

export type ReceiverHttpResponse = {
  statusCode: number;
  contentType: "text/plain; charset=utf-8" | "application/json; charset=utf-8";
  body: string;
};
