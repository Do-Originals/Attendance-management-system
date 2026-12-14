import { connection } from "next/server";

export async function GET(): Promise<Response> {
  // Ensure the health check always executes at request time when cacheComponents is enabled.
  await connection();

  return Response.json(
    {
      status: "ok",
      service: "DO Originals HRMS ADMS Receiver",
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
