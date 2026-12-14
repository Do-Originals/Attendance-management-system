const IST_OFFSET_MINUTES = 330; // Asia/Kolkata (UTC+05:30)
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60_000;
const MIN_VALID_YEAR = 2020;
const MAX_FUTURE_DRIFT_MS = 24 * 60 * 60 * 1000;

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): boolean {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return false;
  }

  const probe = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Parses a device wall-clock timestamp (e.g. "2026-12-14 09:28:00") in
 * Asia/Kolkata (+05:30) and returns the exact UTC ISO instant.
 */
export function parseDeviceLocalTimestamp(
  raw: string,
  timezone = "Asia/Kolkata",
  now: Date = new Date()
): { ok: true; isoUtc: string; normalizedLocal: string } | { ok: false; reason: string } {
  if (timezone !== "Asia/Kolkata") {
    return { ok: false, reason: `Unsupported device timezone: ${timezone}` };
  }

  const trimmed = raw.trim();
  const match = TIMESTAMP_PATTERN.exec(trimmed);
  if (!match) {
    return { ok: false, reason: "Invalid timestamp format" };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (year < MIN_VALID_YEAR) {
    return { ok: false, reason: "Timestamp year out of acceptable range" };
  }

  if (!isValidCalendarDate(year, month, day, hour, minute, second)) {
    return { ok: false, reason: "Invalid calendar date or time component" };
  }

  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS;

  if (utcMs > now.getTime() + MAX_FUTURE_DRIFT_MS) {
    return { ok: false, reason: "Timestamp exceeds future drift threshold" };
  }

  const normalizedLocal = `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`;
  return {
    ok: true,
    isoUtc: new Date(utcMs).toISOString(),
    normalizedLocal,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Formats a UTC Date as "YYYY-MM-DD HH:MM:SS" in Asia/Kolkata.
 */
export function formatIstDateTime(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(
    ist.getUTCDate()
  )} ${pad2(ist.getUTCHours())}:${pad2(ist.getUTCMinutes())}:${pad2(
    ist.getUTCSeconds()
  )}`;
}

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Kolkata for a UTC ISO timestamp,
 * along with the exact UTC ISO bounds [start, end) covering that IST day.
 */
export function getIstDateBounds(isoUtc: string): {
  attendanceDate: string;
  startIsoInclusive: string;
  endIsoExclusive: string;
} {
  const utcMs = Date.parse(isoUtc);
  const ist = new Date(utcMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();

  const attendanceDate = `${year}-${pad2(month)}-${pad2(day)}`;
  const startUtcMs = Date.UTC(year, month - 1, day, 0, 0, 0) - IST_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;

  return {
    attendanceDate,
    startIsoInclusive: new Date(startUtcMs).toISOString(),
    endIsoExclusive: new Date(endUtcMs).toISOString(),
  };
}

/**
 * Computes lateness in minutes relative to the employee's shift start + grace
 * window in Asia/Kolkata.
 */
export function calculateLateness(
  firstCheckInIsoUtc: string,
  attendanceDate: string,
  shiftStartTime = "09:30:00",
  graceMinutes = 15
): { isLate: boolean; lateMinutes: number } {
  const [yStr, mStr, dStr] = attendanceDate.split("-");
  const [hhStr, mmStr, ssStr] = shiftStartTime.split(":");

  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const hh = Number(hhStr ?? 9);
  const mm = Number(mmStr ?? 30);
  const ss = Number(ssStr ?? 0);

  const shiftStartUtcMs =
    Date.UTC(year, month - 1, day, hh, mm, ss) - IST_OFFSET_MS;
  const checkInUtcMs = Date.parse(firstCheckInIsoUtc);

  const rawDiffMinutes = Math.floor((checkInUtcMs - shiftStartUtcMs) / 60_000);
  if (rawDiffMinutes <= graceMinutes) {
    return { isLate: false, lateMinutes: 0 };
  }

  return {
    isLate: true,
    lateMinutes: rawDiffMinutes,
  };
}
