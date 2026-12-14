import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AdmsIngestionService } from "../../src/server/biometric/ingestion-service";
import type {
  AdmsLogger,
  ReceiverHttpResponse,
} from "../../src/server/biometric/types";

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

export type AdmsHttpHandlerOptions = {
  service: AdmsIngestionService;
  logger: AdmsLogger;
  sharedSecret?: string;
  logRequests?: boolean;
  maxBodyBytes?: number;
};

class PayloadTooLargeError extends Error {}

function verifySharedSecret(
  providedHeader: string | string[] | undefined,
  expectedSecret: string
): boolean {
  if (typeof providedHeader !== "string" || providedHeader.length === 0) {
    return false;
  }

  const providedBuf = Buffer.from(providedHeader, "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(providedBuf, expectedBuf);
}

function readRequestBody(
  req: IncomingMessage,
  maxBytes: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.pause();
        reject(new PayloadTooLargeError("Request body exceeded size limit"));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function writeResponse(res: ServerResponse, payload: ReceiverHttpResponse): void {
  res.statusCode = payload.statusCode;
  res.setHeader("Content-Type", payload.contentType);
  res.setHeader("Cache-Control", "no-store");
  res.end(payload.body);
}

/**
 * Creates a Node.js HTTP request handler for the standalone ADMS receiver.
 * Keeps HTTP/1.0 tolerance and exact text/plain responses outside Next.js serverless limits.
 */
export function createAdmsHttpHandler(options: AdmsHttpHandlerOptions) {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  return async function handleAdmsRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const rawUrl = req.url ?? "/";

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, "http://localhost");
    } catch {
      writeResponse(res, {
        statusCode: 400,
        contentType: "text/plain; charset=utf-8",
        body: "ERROR: INVALID URL",
      });
      return;
    }

    const pathname = parsedUrl.pathname;

    if (method === "GET" && pathname === "/health") {
      writeResponse(res, {
        statusCode: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ status: "ok" }),
      });
      return;
    }

    if (
      options.sharedSecret &&
      !verifySharedSecret(req.headers["x-adms-proxy-secret"], options.sharedSecret)
    ) {
      options.logger.warn("Rejected ADMS request due to invalid proxy secret", {
        method,
        pathname,
      });
      writeResponse(res, {
        statusCode: 401,
        contentType: "text/plain; charset=utf-8",
        body: "ERROR: UNAUTHORIZED",
      });
      return;
    }

    if (options.logRequests) {
      // Sanitized diagnostic logging: never logs secrets, cookies, or auth headers.
      options.logger.info("Incoming ADMS request", {
        method,
        pathname,
        httpVersion: req.httpVersion,
        sn: parsedUrl.searchParams.get("SN") ?? null,
        table: parsedUrl.searchParams.get("table") ?? null,
        contentType: req.headers["content-type"] ?? null,
        contentLength: req.headers["content-length"] ?? null,
      });
    }

    let body = "";
    if (method === "POST") {
      const contentLength = Number(req.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
        res.setHeader("Connection", "close");
        writeResponse(res, {
          statusCode: 413,
          contentType: "text/plain; charset=utf-8",
          body: "ERROR: PAYLOAD TOO LARGE",
        });
        req.resume();
        return;
      }

      try {
        body = await readRequestBody(req, maxBodyBytes);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) {
          res.setHeader("Connection", "close");
          writeResponse(res, {
            statusCode: 413,
            contentType: "text/plain; charset=utf-8",
            body: "ERROR: PAYLOAD TOO LARGE",
          });
          res.on("finish", () => {
            req.destroy();
          });
          return;
        }
        options.logger.error("Failed reading ADMS request body", {
          method,
          pathname,
        });
        writeResponse(res, {
          statusCode: 400,
          contentType: "text/plain; charset=utf-8",
          body: "ERROR: UNREADABLE BODY",
        });
        return;
      }
    }

    let response: ReceiverHttpResponse;
    if (pathname === "/iclock/cdata" && method === "GET") {
      response = await options.service.handleHandshake(parsedUrl.searchParams);
    } else if (pathname === "/iclock/cdata" && method === "POST") {
      response = await options.service.handleAttendanceUpload(
        parsedUrl.searchParams,
        body
      );
    } else if (pathname === "/iclock/getrequest" && method === "GET") {
      response = await options.service.handleCommandPoll(parsedUrl.searchParams);
    } else if (pathname === "/iclock/devicecmd" && method === "POST") {
      response = await options.service.handleCommandAck(
        parsedUrl.searchParams,
        body
      );
    } else {
      response = {
        statusCode: 404,
        contentType: "text/plain; charset=utf-8",
        body: "NOT FOUND",
      };
    }

    writeResponse(res, response);
  };
}
