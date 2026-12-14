import type { AttendanceRecordStatus } from "../../types/database";
import {
  buildDedupKey,
  buildHandshakeResponse,
  extractSerialNumber,
  isAttendanceTable,
  isBiometricMediaTable,
  normalizeTableName,
  parseAttendancePayload,
} from "./adms-parser";
import { calculateLateness, getIstDateBounds } from "./time";
import type {
  AdmsLogger,
  BiometricDeviceRecord,
  BiometricRepository,
  EmployeeLookupRecord,
  ReceiverHttpResponse,
} from "./types";

const HALF_DAY_THRESHOLD_MINUTES = 240;

function plainText(statusCode: number, body: string): ReceiverHttpResponse {
  return {
    statusCode,
    contentType: "text/plain; charset=utf-8",
    body,
  };
}

export class AdmsIngestionService {
  constructor(
    private readonly repo: BiometricRepository,
    private readonly logger: AdmsLogger
  ) {}

  private async validateDevice(
    params: URLSearchParams,
    routeLabel: string
  ): Promise<
    | { ok: true; device: BiometricDeviceRecord }
    | { ok: false; response: ReceiverHttpResponse }
  > {
    const serialNumber = extractSerialNumber(params);
    if (!serialNumber) {
      this.logger.warn("Rejected ADMS request with missing/invalid SN", {
        route: routeLabel,
      });
      return { ok: false, response: plainText(400, "ERROR: INVALID SN") };
    }

    let device: BiometricDeviceRecord | null;
    try {
      device = await this.repo.findDeviceBySerial(serialNumber);
    } catch (err) {
      this.logger.error("Database failure looking up biometric device", {
        route: routeLabel,
        serialNumber,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      return {
        ok: false,
        response: plainText(500, "ERROR: DATABASE UNAVAILABLE"),
      };
    }

    if (!device) {
      this.logger.warn("Rejected request from unregistered device", {
        route: routeLabel,
        serialNumber,
      });
      await this.safeAudit({
        actorType: "biometric_receiver",
        action: "device_rejected_unknown",
        entityType: "biometric_device",
        entityId: serialNumber,
        metadata: { route: routeLabel },
      });
      return { ok: false, response: plainText(403, "ERROR: UNKNOWN DEVICE") };
    }

    if (!device.isActive) {
      this.logger.warn("Rejected request from inactive device", {
        route: routeLabel,
        deviceId: device.id,
        serialNumber,
      });
      await this.safeAudit({
        actorType: "biometric_receiver",
        action: "device_rejected_inactive",
        entityType: "biometric_device",
        entityId: device.id,
        metadata: { serialNumber, route: routeLabel },
      });
      return { ok: false, response: plainText(403, "ERROR: DEVICE INACTIVE") };
    }

    return { ok: true, device };
  }

  async handleHandshake(
    params: URLSearchParams,
    now: Date = new Date()
  ): Promise<ReceiverHttpResponse> {
    const auth = await this.validateDevice(params, "GET /iclock/cdata");
    if (!auth.ok) {
      return auth.response;
    }

    try {
      await this.repo.touchDeviceSeen(auth.device.id, false, now.toISOString());
    } catch (err) {
      this.logger.error("Database failure updating device handshake heartbeat", {
        deviceId: auth.device.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      return plainText(500, "ERROR: DATABASE UNAVAILABLE");
    }

    return plainText(200, buildHandshakeResponse(auth.device, now));
  }

  async handleAttendanceUpload(
    params: URLSearchParams,
    rawBody: string,
    now: Date = new Date()
  ): Promise<ReceiverHttpResponse> {
    const auth = await this.validateDevice(params, "POST /iclock/cdata");
    if (!auth.ok) {
      return auth.response;
    }

    const tableName = normalizeTableName(params);
    if (!tableName) {
      return plainText(400, "ERROR: MISSING TABLE");
    }

    // Explicitly discard biometric templates/photos without storing them.
    if (isBiometricMediaTable(tableName)) {
      this.logger.info("Discarded biometric media payload per security policy", {
        deviceId: auth.device.id,
        table: tableName,
      });
      return plainText(200, "OK");
    }

    if (!isAttendanceTable(tableName)) {
      // Non-attendance control/operational tables (e.g. OPERLOG) are acknowledged
      // without storing biometric templates or unneeded device internals.
      this.logger.info("Acknowledged non-attendance ADMS table", {
        deviceId: auth.device.id,
        table: tableName,
      });
      try {
        await this.repo.touchDeviceSeen(auth.device.id, false, now.toISOString());
      } catch (err) {
        this.logger.error("Database failure updating device seen timestamp", {
          deviceId: auth.device.id,
          error: err instanceof Error ? err.message : "Unknown error",
        });
        return plainText(500, "ERROR: DATABASE UNAVAILABLE");
      }
      return plainText(200, "OK");
    }

    const parsed = parseAttendancePayload(
      rawBody,
      tableName,
      auth.device.timezone,
      now
    );

    if (!parsed.ok) {
      this.logger.warn("Rejected invalid attendance payload", {
        deviceId: auth.device.id,
        serialNumber: auth.device.serialNumber,
        reason: parsed.reason,
      });
      await this.safeAudit({
        actorType: "biometric_receiver",
        action: "attendance_payload_invalid",
        entityType: "biometric_device",
        entityId: auth.device.id,
        metadata: { table: tableName, reason: parsed.reason },
      });
      return plainText(400, `ERROR: ${parsed.reason.toUpperCase()}`);
    }

    if (parsed.events.length === 0) {
      try {
        await this.repo.touchDeviceSeen(auth.device.id, true, now.toISOString());
      } catch (err) {
        this.logger.error("Database failure on empty attendance batch", {
          deviceId: auth.device.id,
          error: err instanceof Error ? err.message : "Unknown error",
        });
        return plainText(500, "ERROR: DATABASE UNAVAILABLE");
      }
      return plainText(200, "OK: 0");
    }

    const employeeCache = new Map<string, EmployeeLookupRecord | null>();
    const affectedEmployeeDates = new Map<
      string,
      { employee: EmployeeLookupRecord; attendanceDate: string; startIso: string; endIso: string }
    >();

    let insertedCount = 0;
    let duplicateCount = 0;
    let unmappedCount = 0;
    const seenInBatch = new Set<string>();

    try {
      for (const event of parsed.events) {
        const dedupKey = buildDedupKey(
          auth.device.id,
          event.deviceUserId,
          event.punchedAtIso
        );

        if (seenInBatch.has(dedupKey)) {
          duplicateCount += 1;
          continue;
        }
        seenInBatch.add(dedupKey);

        let employee = employeeCache.get(event.deviceUserId);
        if (employee === undefined) {
          employee = await this.repo.findEmployeeByBiometricUserId(
            event.deviceUserId
          );
          employeeCache.set(event.deviceUserId, employee);
        }

        const mappingStatus = employee ? "matched" : "unmapped_employee";
        if (!employee) {
          unmappedCount += 1;
        }

        const insertResult = await this.repo.insertAttendanceEvent({
          deviceId: auth.device.id,
          employeeId: employee ? employee.id : null,
          deviceUserId: event.deviceUserId,
          deviceEventId: event.deviceEventId,
          punchedAt: event.punchedAtIso,
          deviceLocalTimestamp: event.deviceLocalTimestamp,
          deviceTimezone: auth.device.timezone,
          punchType: event.punchType,
          verifyMode: event.verifyMode,
          mappingStatus,
          dedupKey,
          rawPayload: event.sanitizedPayload,
        });

        if (insertResult === "duplicate") {
          duplicateCount += 1;
        } else {
          insertedCount += 1;
          if (employee) {
            const bounds = getIstDateBounds(event.punchedAtIso);
            const mapKey = `${employee.id}:${bounds.attendanceDate}`;
            if (!affectedEmployeeDates.has(mapKey)) {
              affectedEmployeeDates.set(mapKey, {
                employee,
                attendanceDate: bounds.attendanceDate,
                startIso: bounds.startIsoInclusive,
                endIso: bounds.endIsoExclusive,
              });
            }
          }
        }
      }

      for (const target of affectedEmployeeDates.values()) {
        await this.recomputeDailyAttendanceRecord(
          target.employee,
          target.attendanceDate,
          target.startIso,
          target.endIso
        );
      }

      await this.repo.touchDeviceSeen(auth.device.id, true, now.toISOString());
    } catch (err) {
      this.logger.error("Database failure during attendance batch ingestion", {
        deviceId: auth.device.id,
        serialNumber: auth.device.serialNumber,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      await this.safeAudit({
        actorType: "biometric_receiver",
        action: "attendance_ingestion_db_error",
        entityType: "biometric_device",
        entityId: auth.device.id,
        metadata: {
          table: tableName,
          attemptedCount: parsed.events.length,
        },
      });
      // Return 500 so the device retains unsaved logs instead of clearing its buffer.
      return plainText(500, "ERROR: DATABASE UNAVAILABLE");
    }

    if (unmappedCount > 0 || parsed.invalidLines.length > 0) {
      await this.safeAudit({
        actorType: "biometric_receiver",
        action: "attendance_batch_warnings",
        entityType: "biometric_device",
        entityId: auth.device.id,
        metadata: {
          insertedCount,
          duplicateCount,
          unmappedCount,
          invalidLineCount: parsed.invalidLines.length,
        },
      });
    }

    this.logger.info("Processed ADMS attendance batch", {
      deviceId: auth.device.id,
      insertedCount,
      duplicateCount,
      unmappedCount,
      invalidLineCount: parsed.invalidLines.length,
    });

    const acknowledgedCount = insertedCount + duplicateCount;
    return plainText(200, `OK: ${acknowledgedCount}`);
  }

  async handleCommandPoll(
    params: URLSearchParams,
    now: Date = new Date()
  ): Promise<ReceiverHttpResponse> {
    const auth = await this.validateDevice(params, "GET /iclock/getrequest");
    if (!auth.ok) {
      return auth.response;
    }

    try {
      await this.repo.touchDeviceSeen(auth.device.id, false, now.toISOString());
    } catch (err) {
      this.logger.error("Database failure during device command poll", {
        deviceId: auth.device.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      return plainText(500, "ERROR: DATABASE UNAVAILABLE");
    }

    return plainText(200, "OK");
  }

  async handleCommandAck(
    params: URLSearchParams,
    rawBody: string,
    now: Date = new Date()
  ): Promise<ReceiverHttpResponse> {
    const auth = await this.validateDevice(params, "POST /iclock/devicecmd");
    if (!auth.ok) {
      return auth.response;
    }

    try {
      await this.repo.touchDeviceSeen(auth.device.id, false, now.toISOString());
    } catch (err) {
      this.logger.error("Database failure during device command ack", {
        deviceId: auth.device.id,
        error: err instanceof Error ? err.message : "Unknown error",
      });
      return plainText(500, "ERROR: DATABASE UNAVAILABLE");
    }

    this.logger.info("Received device command acknowledgment", {
      deviceId: auth.device.id,
      bodyLength: rawBody.trim().length,
    });

    return plainText(200, "OK");
  }

  private async recomputeDailyAttendanceRecord(
    employee: EmployeeLookupRecord,
    attendanceDate: string,
    startIsoInclusive: string,
    endIsoExclusive: string
  ): Promise<void> {
    const existing = await this.repo.findAttendanceRecord(
      employee.id,
      attendanceDate
    );
    if (existing && existing.source === "manual_hr") {
      // Preserve explicit HR manual overrides for the day.
      return;
    }

    const dayEvents = await this.repo.listEmployeeEventsForDateRange(
      employee.id,
      startIsoInclusive,
      endIsoExclusive
    );
    if (dayEvents.length === 0) {
      return;
    }

    const sortedTimes = dayEvents
      .map((row) => row.punchedAt)
      .sort((a, b) => Date.parse(a) - Date.parse(b));

    const firstCheckIn = sortedTimes[0];
    const lastCheckOut =
      sortedTimes.length > 1 ? sortedTimes[sortedTimes.length - 1] : null;

    const workedMinutes = lastCheckOut
      ? Math.max(
          0,
          Math.floor(
            (Date.parse(lastCheckOut) - Date.parse(firstCheckIn)) / 60_000
          )
        )
      : 0;

    let status: AttendanceRecordStatus = "incomplete";
    if (lastCheckOut) {
      status =
        workedMinutes >= HALF_DAY_THRESHOLD_MINUTES ? "present" : "half_day";
    }

    const lateness = calculateLateness(
      firstCheckIn,
      attendanceDate,
      employee.schedule?.startTime ?? "09:30:00",
      employee.schedule?.graceMinutes ?? 15
    );

    await this.repo.upsertDailyAttendanceRecord({
      employeeId: employee.id,
      attendanceDate,
      firstCheckIn,
      lastCheckOut,
      totalPunches: sortedTimes.length,
      workedMinutes,
      status,
      isLate: lateness.isLate,
      lateMinutes: lateness.lateMinutes,
    });
  }

  private async safeAudit(
    input: Parameters<BiometricRepository["writeAuditLog"]>[0]
  ): Promise<void> {
    try {
      await this.repo.writeAuditLog(input);
    } catch (err) {
      this.logger.error("Failed to write audit log", {
        action: input.action,
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  }
}
