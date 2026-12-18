import { apiError, jsonNoStore } from "@/lib/http";
import { deleteUnusedMediaAssets, storeMediaFile } from "@/lib/media-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get("content-length") || 0);
    const maxBytes = Number(process.env.LOCAL_IMAGE_MAX_BYTES || 20 * 1024 * 1024);
    if (contentLength > maxBytes + 1024 * 1024) {
      return apiError(new Error("Tệp tải lên vượt giới hạn cho phép"), 413);
    }

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return apiError(new Error("Thiếu tệp ảnh"), 400);
    }

    const image = await storeMediaFile(file);
    return jsonNoStore({ ok: true, image });
  } catch (error) {
    return apiError(error, 400);
  }
}

export async function DELETE(request: Request) {
  try {
    const body = (await request.json()) as { assetIds?: unknown };
    const assetIds = Array.isArray(body.assetIds)
      ? body.assetIds.filter((value): value is string => typeof value === "string")
      : [];
    if (assetIds.length === 0) {
      return apiError(new Error("Danh sách assetId không hợp lệ"), 400);
    }

    const cleanup = await deleteUnusedMediaAssets(assetIds);
    return jsonNoStore(
      { ok: cleanup.failed.length === 0 && cleanup.skipped.length === 0, cleanup },
      { status: cleanup.failed.length > 0 ? 502 : cleanup.skipped.length > 0 ? 409 : 200 },
    );
  } catch (error) {
    return apiError(error, 400);
  }
}
