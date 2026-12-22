import { apiError, jsonNoStore } from "@/lib/http";
import {
  cancelServerImageCacheWarmup,
  getServerImageCacheStatus,
  getServerImageCacheSummary,
  startServerImageCacheWarmup,
} from "@/lib/server-image-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const isSameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  if (!origin) {
    return request.headers.get("sec-fetch-site") === "same-origin";
  }
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
};

const rejectCrossOrigin = (): Response =>
  Response.json(
    { ok: false, message: "Yêu cầu không cùng nguồn với LocalPage." },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );

export async function GET(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return rejectCrossOrigin();
  try {
    const [status, summary] = await Promise.all([
      Promise.resolve(getServerImageCacheStatus()),
      getServerImageCacheSummary(),
    ]);
    return jsonNoStore({ ok: true, status, summary });
  } catch (error) {
    return apiError(error, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return rejectCrossOrigin();
  try {
    const status = await startServerImageCacheWarmup();
    return jsonNoStore({ ok: true, status });
  } catch (error) {
    return apiError(error, 500);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return rejectCrossOrigin();
  cancelServerImageCacheWarmup();
  return jsonNoStore({ ok: true, status: getServerImageCacheStatus() });
}
