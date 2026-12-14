import type { Json, PunchType } from "../../types/database";
import { formatIstDateTime, parseDeviceLocalTimestamp } from "./time";
import type { BiometricDeviceRecord, ParsedAttendanceEvent } from "./types";

const SERIAL_NUMBER_PATTERN = /^[A-Za-z0-9_-]{3,64}$/;
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_LINES_PER_BATCH = 5000;

const FORBIDDEN_MEDIA_KEYS = new Set([
  "template",
  "fingerprint",
  "biometric_image",
  "face_template",
  "photo",
  "tmp",
  "pic",
]);

const BIOMETRIC_MEDIA_TABLES = new Set([
  "USERPIC",
  "BIODATA",
  "BIOPHOTO",
  "FINGERTMP",
  "FACE",
  "TEMPLATE",
]);

const PUNCH_TYPE_MAP: Record<string, PunchType> = {
  "0": "check_in",
  "1": "check_out",
  "2": "break_out",
  "3": "break_in",
  "4": "overtime_in",
  "5": "overtime_out",
};

const VERIFY_MODE_MAP: Record<string, string> = {
  "0": "password",
  "1": "fingerprint",
  "2": "card",
  "3": "password",
  "4": "card",
  "15": "face",
};

export function extractSerialNumber(params: URLSearchParams): string | null {
  const sn = params.get("SN")?.trim();
  if (!sn || !SERIAL_NUMBER_PATTERN.test(sn)) {
    return null;
  }
  return sn;
}

export function normalizeTableName(params: URLSearchParams): string {
  return (params.get("table") ?? "").trim().toUpperCase();
}

export function isAttendanceTable(tableName: string): boolean {
  return (
    tableName === "ATTLOG" ||
    tableName === "ATLOG" ||
    tableName === "RTLOG"
  );
}

export function isBiometricMediaTable(tableName: string): boolean {
  return BIOMETRIC_MEDIA_TABLES.has(tableName);
}

/**
 * Strips any forbidden biometric media keys before storing diagnostic metadata.
 */
export function sanitizePayloadObject(
  input: Record<string, string | number | boolean | null>
): Json {
  const clean: Record<string, Json> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!FORBIDDEN_MEDIA_KEYS.has(key.toLowerCase())) {
      clean[key] = value;
    }
  }
  return clean;
}

export type ParseAttendanceBatchResult =
  | {
      ok: true;
      events: ParsedAttendanceEvent[];
      invalidLines: { lineNumber: number; reason: string }[];
    }
  | {
      ok: false;
      reason: string;
    };

/**
 * Parses tab-delimited ADMS ATTLOG / atlog payloads.
 * Expected standard line fields:
 *   UserID \t YYYY-MM-DD HH:MM:SS \t StatusCode \t VerifyMode \t WorkCode ...
 */
export function parseAttendancePayload(
  rawBody: string,
  tableName: string,
  deviceTimezone = "Asia/Kolkata",
  now: Date = new Date()
): ParseAttendanceBatchResult {
  const normalizedBody = rawBody.replace(/\r\n/g, "\n").trim();
  if (normalizedBody.length === 0) {
    return { ok: true, events: [], invalidLines: [] };
  }

  const rawLines = normalizedBody
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);

  if (rawLines.length > MAX_LINES_PER_BATCH) {
    return {
      ok: false,
      reason: `Batch exceeds maximum allowed lines (${MAX_LINES_PER_BATCH})`,
    };
  }

  const events: ParsedAttendanceEvent[] = [];
  const invalidLines: { lineNumber: number; reason: string }[] = [];

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const lineNumber = idx + 1;
    const cols = rawLines[idx].split("\t");

    if (cols.length < 2) {
      invalidLines.push({ lineNumber, reason: "Missing required tab-separated columns" });
      continue;
    }

    const deviceUserId = cols[0].trim();
    if (!USER_ID_PATTERN.test(deviceUserId)) {
      invalidLines.push({ lineNumber, reason: "Invalid device user ID" });
      continue;
    }

    const tsResult = parseDeviceLocalTimestamp(cols[1], deviceTimezone, now);
    if (!tsResult.ok) {
      invalidLines.push({ lineNumber, reason: tsResult.reason });
      continue;
    }

    const statusCode = (cols[2] ?? "").trim();
    const verifyCode = (cols[3] ?? "").trim();
    const workCode = (cols[4] ?? "").trim();

    const punchType: PunchType = PUNCH_TYPE_MAP[statusCode] ?? "unknown";
    const verifyMode =
      verifyCode.length > 0
        ? VERIFY_MODE_MAP[verifyCode] ?? `code_${verifyCode}`
        : null;

    events.push({
      deviceUserId,
      deviceLocalTimestamp: tsResult.normalizedLocal,
      punchedAtIso: tsResult.isoUtc,
      punchType,
      verifyMode,
      deviceEventId: null,
      sanitizedPayload: sanitizePayloadObject({
        table: tableName,
        lineNumber,
        statusCode: statusCode || null,
        verifyCode: verifyCode || null,
        workCode: workCode || null,
      }),
    });
  }

  if (events.length === 0 && invalidLines.length > 0) {
    return {
      ok: false,
      reason: `No valid attendance events parsed (${invalidLines[0].reason})`,
    };
  }

  return { ok: true, events, invalidLines };
}

export function buildDedupKey(
  deviceId: string,
  deviceUserId: string,
  punchedAtIso: string
): string {
  return `${deviceId}:${deviceUserId}:${punchedAtIso}`;
}

/**
 * Standard ZKTeco/eSSL Push SDK plain-text handshake payload.
 * Must be verified against the physical MB160 unit during controlled testing.
 */
export function buildHandshakeResponse(
  device: BiometricDeviceRecord,
  now: Date = new Date()
): string {
  const istTime = formatIstDateTime(now);
  return [
    `GET OPTION FROM: ${device.serialNumber}`,
    "Stamp=0",
    "OpStamp=0",
    "PhotoStamp=0",
    "ErrorDelay=60",
    "Delay=15",
    "TransTimes=00:00-23:59",
    "TransInterval=1",
    "TransFlag=1111000000",
    "TimeZone=5.5",
    `Time=${istTime}`,
    "Realtime=1",
    "Encrypt=0",
  ].join("\n");
}
