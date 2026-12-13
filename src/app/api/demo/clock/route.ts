import { createDemoClockHandlers } from "@/server/services/demo-clock.service";

const { GET: handleGet, POST: handlePost } = createDemoClockHandlers();

export async function GET(request: Request): Promise<Response> {
  return handleGet(request);
}

export async function POST(request: Request): Promise<Response> {
  return handlePost(request);
}
