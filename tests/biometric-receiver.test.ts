import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createAdmsHttpHandler } from "../services/adms-receiver/http-handler";
import { AdmsIngestionService } from "../src/server/biometric/ingestion-service";
import type {
  AdmsLogger,
  AttendanceEventInsertInput,
  AuditLogInput,
  BiometricDeviceRecord,
  BiometricRepository,
  DailyEventSummaryRow,
  EmployeeLookupRecord,
  ExistingDailyRecord,
  InsertAttendanceEventResult,
  UpsertDailyAttendanceInput,
} from "../src/server/biometric/types";

class FakeBiometricRepository implements BiometricRepository {
  devices = new Map<string, BiometricDeviceRecord>();
  employees = new Map<string, EmployeeLookupRecord>();
  events: AttendanceEventInsertInput[] = [];
  dailyRecords = new Map<string, UpsertDailyAttendanceInput & { source: string }>();
  auditLogs: AuditLogInput[] = [];
  failOn: "findDevice" | "insertEvent" | "touchDevice" | null = null;
  touchCount = 0;

  async findDeviceBySerial(
    serialNumber: string
  ): Promise<BiometricDeviceRecord | null> {
    if (this.failOn === "findDevice") {
      throw new Error("Simulated Postgres connection timeout");
    }
    return this.devices.get(serialNumber) ?? null;
  }

  async touchDeviceSeen(): Promise<void> {
    if (this.failOn === "touchDevice") {
      throw new Error("Simulated heartbeat write failure");
    }
    this.touchCount += 1;
  }

  async findEmployeeByBiometricUserId(
    biometricUserId: string
  ): Promise<EmployeeLookupRecord | null> {
    return this.employees.get(biometricUserId) ?? null;
  }

  async insertAttendanceEvent(
    input: AttendanceEventInsertInput
  ): Promise<InsertAttendanceEventResult> {
    if (this.failOn === "insertEvent") {
      throw new Error("Simulated database insert failure");
    }

    const exists = this.events.some(
      (ev) =>
        ev.dedupKey === input.dedupKey ||
        (ev.deviceId === input.deviceId &&
          ev.deviceUserId === input.deviceUserId &&
          ev.punchedAt === input.punchedAt)
    );
    if (exists) {
      return "duplicate";
    }

    this.events.push(input);
    return "inserted";
  }

  async listEmployeeEventsForDateRange(
    employeeId: string,
    startIsoInclusive: string,
    endIsoExclusive: string
  ): Promise<DailyEventSummaryRow[]> {
    const startMs = Date.parse(startIsoInclusive);
    const endMs = Date.parse(endIsoExclusive);

    return this.events
      .filter((ev) => {
        if (ev.employeeId !== employeeId) return false;
        const ms = Date.parse(ev.punchedAt);
        return ms >= startMs && ms < endMs;
      })
      .map((ev) => ({ punchedAt: ev.punchedAt }));
  }

  async findAttendanceRecord(
    employeeId: string,
    attendanceDate: string
  ): Promise<ExistingDailyRecord | null> {
    const rec = this.dailyRecords.get(`${employeeId}:${attendanceDate}`);
    return rec ? { id: `${employeeId}:${attendanceDate}`, source: rec.source } : null;
  }

  async upsertDailyAttendanceRecord(
    input: UpsertDailyAttendanceInput
  ): Promise<void> {
    this.dailyRecords.set(`${input.employeeId}:${input.attendanceDate}`, {
      ...input,
      source: "biometric_adms",
    });
  }

  async writeAuditLog(input: AuditLogInput): Promise<void> {
    this.auditLogs.push(input);
  }
}

function createSilentLogger() {
  const entries: { level: string; message: string; meta?: Record<string, unknown> }[] =
    [];
  const logger: AdmsLogger = {
    info: (message, meta) => entries.push({ level: "info", message, meta }),
    warn: (message, meta) => entries.push({ level: "warn", message, meta }),
    error: (message, meta) => entries.push({ level: "error", message, meta }),
  };
  return { logger, entries };
}

async function withReceiverServer(
  options: { sharedSecret?: string; maxBodyBytes?: number },
  run: (baseUrl: string, repo: FakeBiometricRepository, logs: ReturnType<typeof createSilentLogger>["entries"]) => Promise<void>
) {
  const repo = new FakeBiometricRepository();
  repo.devices.set("DEMO-MB160-0001", {
    id: "dev-uuid-1",
    serialNumber: "DEMO-MB160-0001",
    name: "Test Office Entrance",
    timezone: "Asia/Kolkata",
    isActive: true,
  });
  repo.employees.set("101", {
    id: "emp-uuid-101",
    biometricUserId: "101",
    employmentStatus: "active",
    schedule: {
      startTime: "09:30:00",
      endTime: "18:30:00",
      graceMinutes: 15,
      timezone: "Asia/Kolkata",
    },
  });

  const { logger, entries } = createSilentLogger();
  const service = new AdmsIngestionService(repo, logger);
  const handler = createAdmsHttpHandler({
    service,
    logger,
    sharedSecret: options.sharedSecret,
    logRequests: true,
    maxBodyBytes: options.maxBodyBytes,
  });

  const server = createServer((req, res) => {
    void handler(req, res);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl, repo, entries);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test("valid attendance event: parses ATTLOG, converts IST->UTC, updates daily summary, returns OK: 2", async () => {
  await withReceiverServer({}, async (baseUrl, repo) => {
    const now = new Date();
    const todayIst = new Date(now.getTime() + 330 * 60_000);
    const yyyy = todayIst.getUTCFullYear();
    const mm = String(todayIst.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(todayIst.getUTCDate()).padStart(2, "0");
    const dateStr = `${yyyy}-${mm}-${dd}`;

    const body = [
      `101\t${dateStr} 09:25:00\t0\t1\t0`,
      `101\t${dateStr} 18:35:00\t1\t1\t0`,
    ].join("\n");

    const res = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG&Stamp=0`,
      {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
      }
    );

    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(await res.text(), "OK: 2");
    assert.equal(repo.events.length, 2);
    assert.equal(repo.events[0].mappingStatus, "matched");
    assert.equal(repo.events[0].verifyMode, "fingerprint");
    assert.equal(repo.events[0].punchType, "check_in");

    const daily = repo.dailyRecords.get(`emp-uuid-101:${dateStr}`);
    assert.ok(daily);
    assert.equal(daily.totalPunches, 2);
    assert.equal(daily.workedMinutes, 550);
    assert.equal(daily.status, "present");
    assert.equal(daily.isLate, false);
  });
});

test("supports handshake GET /iclock/cdata, poll GET /iclock/getrequest, and ack POST /iclock/devicecmd", async () => {
  await withReceiverServer({}, async (baseUrl, repo) => {
    const handshake = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&options=all&pushver=2.4.1`
    );
    assert.equal(handshake.status, 200);
    const handshakeBody = await handshake.text();
    assert.match(handshakeBody, /GET OPTION FROM: DEMO-MB160-0001/);
    assert.match(handshakeBody, /TimeZone=5\.5/);

    const poll = await fetch(
      `${baseUrl}/iclock/getrequest?SN=DEMO-MB160-0001`
    );
    assert.equal(poll.status, 200);
    assert.equal(await poll.text(), "OK");

    const ack = await fetch(
      `${baseUrl}/iclock/devicecmd?SN=DEMO-MB160-0001`,
      { method: "POST", body: "ID=1&Return=0&CMD=INFO" }
    );
    assert.equal(ack.status, 200);
    assert.equal(await ack.text(), "OK");
    assert.equal(repo.touchCount, 3);
  });
});

test("invalid payload: rejects malformed attendance lines, missing SN, and oversized bodies; discards biometric media", async () => {
  await withReceiverServer({ maxBodyBytes: 128 }, async (baseUrl, repo) => {
    const missingSn = await fetch(`${baseUrl}/iclock/cdata?table=ATTLOG`, {
      method: "POST",
      body: "101\t2026-12-14 09:00:00\t0\t1",
    });
    assert.equal(missingSn.status, 400);

    const badDate = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=attlog`,
      {
        method: "POST",
        body: "101\t2026-02-30 25:99:00\t0\t1",
      }
    );
    assert.equal(badDate.status, 400);
    assert.equal(repo.events.length, 0);

    const mediaUpload = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=USERPIC`,
      {
        method: "POST",
        body: "PIN=101\tPhoto=BASE64_FAKE_DATA",
      }
    );
    assert.equal(mediaUpload.status, 200);
    assert.equal(await mediaUpload.text(), "OK");
    assert.equal(repo.events.length, 0);

    const tooBig = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`,
      {
        method: "POST",
        body: "x".repeat(256),
      }
    );
    assert.equal(tooBig.status, 413);
  });
});

test("unknown or inactive device: rejects safely and records audit log", async () => {
  await withReceiverServer({}, async (baseUrl, repo) => {
    repo.devices.set("INACTIVE-MB160", {
      id: "dev-uuid-inactive",
      serialNumber: "INACTIVE-MB160",
      name: "Retired Device",
      timezone: "Asia/Kolkata",
      isActive: false,
    });

    const unknownRes = await fetch(
      `${baseUrl}/iclock/cdata?SN=UNKNOWN-999&table=ATTLOG`,
      {
        method: "POST",
        body: "101\t2026-12-14 09:10:00\t0\t1",
      }
    );
    assert.equal(unknownRes.status, 403);
    assert.equal(await unknownRes.text(), "ERROR: UNKNOWN DEVICE");

    const inactiveRes = await fetch(
      `${baseUrl}/iclock/cdata?SN=INACTIVE-MB160&table=ATTLOG`,
      {
        method: "POST",
        body: "101\t2026-12-14 09:10:00\t0\t1",
      }
    );
    assert.equal(inactiveRes.status, 403);
    assert.equal(await inactiveRes.text(), "ERROR: DEVICE INACTIVE");
    assert.equal(repo.events.length, 0);
    assert.equal(repo.auditLogs.length, 2);
  });
});

test("unknown employee: preserves punch safely with mapping_status = unmapped_employee", async () => {
  await withReceiverServer({}, async (baseUrl, repo) => {
    const res = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`,
      {
        method: "POST",
        body: "999\t2026-12-14 09:12:00\t0\t1",
      }
    );

    assert.equal(res.status, 200);
    assert.equal(await res.text(), "OK: 1");
    assert.equal(repo.events.length, 1);
    assert.equal(repo.events[0].employeeId, null);
    assert.equal(repo.events[0].deviceUserId, "999");
    assert.equal(repo.events[0].mappingStatus, "unmapped_employee");
    assert.ok(
      repo.auditLogs.some((log) => log.action === "attendance_batch_warnings")
    );
  });
});

test("duplicate event: deduplicates both in-batch and across retries without inserting duplicates", async () => {
  await withReceiverServer({}, async (baseUrl, repo) => {
    const payload = [
      "101\t2026-12-14 09:20:00\t0\t1",
      "101\t2026-12-14 09:20:00\t0\t1",
    ].join("\n");

    const first = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`,
      { method: "POST", body: payload }
    );
    assert.equal(first.status, 200);
    assert.equal(await first.text(), "OK: 2");
    assert.equal(repo.events.length, 1);

    const replay = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`,
      { method: "POST", body: "101\t2026-12-14 09:20:00\t0\t1" }
    );
    assert.equal(replay.status, 200);
    assert.equal(await replay.text(), "OK: 1");
    assert.equal(repo.events.length, 1);
  });
});

test("database failure: returns HTTP 500 plain-text error so device retains logs without leaking secrets", async () => {
  await withReceiverServer({}, async (baseUrl, repo, logs) => {
    repo.failOn = "insertEvent";

    const res = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`,
      {
        method: "POST",
        body: "101\t2026-12-14 09:20:00\t0\t1",
      }
    );

    assert.equal(res.status, 500);
    const body = await res.text();
    assert.equal(body, "ERROR: DATABASE UNAVAILABLE");
    assert.ok(!body.includes("Simulated"));
    assert.ok(logs.some((entry) => entry.level === "error"));
  });
});

test("incorrect authentication: enforces optional x-adms-proxy-secret when configured", async () => {
  await withReceiverServer(
    { sharedSecret: "super-secret-proxy-token" },
    async (baseUrl) => {
      const missing = await fetch(
        `${baseUrl}/iclock/getrequest?SN=DEMO-MB160-0001`
      );
      assert.equal(missing.status, 401);
      assert.equal(await missing.text(), "ERROR: UNAUTHORIZED");

      const wrong = await fetch(
        `${baseUrl}/iclock/getrequest?SN=DEMO-MB160-0001`,
        { headers: { "x-adms-proxy-secret": "wrong-token" } }
      );
      assert.equal(wrong.status, 401);

      const valid = await fetch(
        `${baseUrl}/iclock/getrequest?SN=DEMO-MB160-0001`,
        { headers: { "x-adms-proxy-secret": "super-secret-proxy-token" } }
      );
      assert.equal(valid.status, 200);
      assert.equal(await valid.text(), "OK");
    }
  );
});

test("early-morning IST punch (01:00 IST) maps to the IST calendar date and preserves manual_hr overrides", async () => {
  await withReceiverServer({}, async (baseUrl, repo) => {
    const res = await fetch(
      `${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`,
      {
        method: "POST",
        body: "101\t2026-12-14 01:00:00\t0\t1",
      }
    );
    assert.equal(res.status, 200);
    assert.ok(repo.dailyRecords.has("emp-uuid-101:2026-12-14"));

    // Mark the next day as manual_hr and confirm subsequent device punch does not overwrite status
    repo.dailyRecords.set("emp-uuid-101:2026-12-13", {
      employeeId: "emp-uuid-101",
      attendanceDate: "2026-12-13",
      firstCheckIn: "2026-12-13T04:00:00.000Z",
      lastCheckOut: "2026-12-13T13:00:00.000Z",
      totalPunches: 2,
      workedMinutes: 540,
      status: "on_leave",
      isLate: false,
      lateMinutes: 0,
      source: "manual_hr",
    });

    await fetch(`${baseUrl}/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG`, {
      method: "POST",
      body: "101\t2026-12-13 10:00:00\t0\t1",
    });

    assert.equal(
      repo.dailyRecords.get("emp-uuid-101:2026-12-13")?.status,
      "on_leave"
    );
  });
});
