# ADMS Biometric Receiver — Local Testing & Request Inspection Guide

> **Important:** Do **not** reconfigure the physical eSSL MB160 (`103.184.155.52:81`) until you have run the synthetic test suite and scheduled a controlled 5-minute LAN test window.

---

## 1. Architecture Decision: Standalone Node.js Receiver

The ADMS receiver runs as a **dedicated Node.js HTTP service** (`services/adms-receiver/server.ts`) rather than inside Next.js App Router Route Handlers.

Why:
- eSSL/ZKTeco ADMS firmware commonly sends **HTTP/1.0**, plain HTTP (e.g., port `81`), and expects unbuffered **`text/plain`** acknowledgments (`OK`, `OK: <n>`, or plain-text handshake lines) without `301`/`308` HTTPS redirects.
- Serverless platforms and strict CDN proxies can reject `HTTP/1.0` or wrap responses, causing biometric terminals to loop and re-send logs.
- Business logic lives cleanly in `src/server/biometric/` and talks directly to Supabase PostgreSQL via `SUPABASE_SERVICE_ROLE_KEY`.

---

## 2. Run the Automated Synthetic Test Suite

```powershell
npm run test:receiver
```

This compiles `services/adms-receiver/`, `src/server/biometric/`, and `tests/` via `tsconfig.receiver.json` into `.build-receiver/` and runs `node --test` against a real local `node:http` server covering:
- Valid `ATTLOG` / `atlog` batches, IST → UTC conversion, and daily `attendance_records` rollups
- Handshake (`GET /iclock/cdata`), command poll (`GET /iclock/getrequest`), and ack (`POST /iclock/devicecmd`)
- Invalid payloads, missing `SN`, malformed dates, oversized bodies (`413`), and discarding biometric media tables (`USERPIC`, etc.)
- Unknown / inactive devices (`403`)
- Unmapped employee IDs (preserved safely as `unmapped_employee`)
- Duplicate event deduplication (in-batch and across retries)
- Simulated database failure (`500 ERROR: DATABASE UNAVAILABLE` without secret leaks)
- Optional proxy auth secret rejection (`401`)

---

## 3. Run the Receiver Locally Against Supabase (Synthetic Tests Only)

1. Make sure `.env.local` has valid `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
2. Ensure you have a **synthetic test device** in `biometric_devices` (e.g., `serial_number = 'DEMO-MB160-0001'`, `is_active = true`).
3. Start the receiver:

```powershell
$env:ADMS_LOG_REQUESTS="true"
npm run receiver:start
```

By default it listens on `http://0.0.0.0:4001`.

### Send Synthetic Requests with PowerShell

Health check:
```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:4001/health"
```

Handshake (`GET /iclock/cdata`):
```powershell
Invoke-WebRequest -Uri "http://127.0.0.1:4001/iclock/cdata?SN=DEMO-MB160-0001&options=all" | Select-Object StatusCode, Content
```

Simulated attendance upload (`POST /iclock/cdata`):
```powershell
$body = "101`t2026-12-14 09:25:00`t0`t1`t0"
Invoke-WebRequest -Method Post -Uri "http://127.0.0.1:4001/iclock/cdata?SN=DEMO-MB160-0001&table=ATTLOG&Stamp=0" -ContentType "text/plain" -Body $body | Select-Object StatusCode, Content
```

---

## 4. How to Inspect Incoming Device Requests

When `ADMS_LOG_REQUESTS=true` is set, every incoming request prints a structured JSON log line to stdout containing:
- `method` (`GET` / `POST`)
- `pathname` (`/iclock/cdata`, `/iclock/getrequest`, `/iclock/devicecmd`, or unexpected path)
- `httpVersion` (`1.0` vs `1.1`)
- `sn` (device serial number)
- `table` (`ATTLOG`, `atlog`, `OPERLOG`, etc.)
- `contentType` and `contentLength`

Secrets (`SUPABASE_SERVICE_ROLE_KEY`, `ADMS_SHARED_SECRET`, `authorization`, `cookie`) are **never** logged.

If the physical MB160 hits a path other than `/iclock/cdata`, `/iclock/getrequest`, or `/iclock/devicecmd` during a controlled LAN test, those logs immediately show the exact path, `httpVersion`, and query parameters emitted by your unit's firmware so we can verify or adjust before production cutover.
