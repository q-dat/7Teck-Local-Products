import { apiError, jsonNoStore } from "@/lib/http";
import {
  clearServerImageStorageDirectory,
  ServerImageStorageError,
  getConfiguredServerImageStorageDirectory,
  setServerImageStorageDirectory,
} from "@/lib/server-images";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const isLocalOrigin = (request: Request): boolean => {
  const origin =
    request.headers.get("origin") ?? request.headers.get("referer");
  if (!origin) return false;

  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1";
  } catch {
    return false;
  }
};

const rejectNonLocalRequest = (): Response =>
  Response.json(
    { ok: false, message: "Chỉ được truy cập cấu hình kho ảnh từ LocalPage trên máy chủ." },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );

export async function GET(request: Request): Promise<Response> {
  if (!isLocalOrigin(request)) return rejectNonLocalRequest();

  try {
    const directory = await getConfiguredServerImageStorageDirectory();
    return jsonNoStore({ ok: true, directory });
  } catch (error) {
    return apiError(
      error,
      error instanceof ServerImageStorageError ? 400 : 500,
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isLocalOrigin(request)) return rejectNonLocalRequest();

  try {
    const body: unknown = await request.json();
    if (
      typeof body !== "object" ||
      body === null ||
      !("directory" in body) ||
      typeof body.directory !== "string"
    ) {
      return apiError(new Error("Thiếu đường dẫn kho ảnh máy chủ."), 400);
    }

    await setServerImageStorageDirectory(body.directory);
    return jsonNoStore({ ok: true });
  } catch (error) {
    return apiError(
      error,
      error instanceof ServerImageStorageError ? 400 : 500,
    );
  }
}

export async function DELETE(request: Request): Promise<Response> {
  if (!isLocalOrigin(request)) return rejectNonLocalRequest();

  try {
    // This removes only the directory setting, never the image files.
    await clearServerImageStorageDirectory();
    return jsonNoStore({ ok: true });
  } catch (error) {
    return apiError(error, 500);
  }
}
