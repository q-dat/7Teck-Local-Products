import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { apiError } from "@/lib/http";
import {
  ensureMediaThumbnail,
  getMediaStoragePath,
  getStoredMediaAsset,
  deleteUnusedMediaAssets,
} from "@/lib/media-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ assetId: string }> };

const createMediaResponse = async (
  request: Request,
  context: RouteContext,
  headOnly = false,
): Promise<Response> => {
  try {
    const { assetId } = await context.params;
    const asset = await getStoredMediaAsset(assetId);
    if (!asset) return new Response(null, { status: 404 });

    const filePath = getMediaStoragePath(asset.storageKey);
    const originalFileInfo = await stat(filePath);
    if (!originalFileInfo.isFile()) return new Response(null, { status: 404 });

    const requestedWidth = Number(new URL(request.url).searchParams.get("w"));
    const shouldResize =
      Number.isInteger(requestedWidth) &&
      requestedWidth >= 64 &&
      requestedWidth <= 1920 &&
      asset.mimeType !== "image/gif";

    let responsePath = filePath;
    let responseSize = originalFileInfo.size;
    let responseType = asset.mimeType;
    let etag = `"${asset.sha256}"`;

    if (shouldResize) {
      try {
        responsePath = await ensureMediaThumbnail(
          asset.assetId,
          asset.storageKey,
          requestedWidth,
        );
        const thumbnailInfo = await stat(responsePath);
        responseSize = thumbnailInfo.size;
        responseType = "image/webp";
        etag = `"${asset.sha256}-${requestedWidth}-webp"`;
      } catch {
        responsePath = filePath;
        responseSize = originalFileInfo.size;
        responseType = asset.mimeType;
        etag = `"${asset.sha256}"`;
      }
    }

    const headers = new Headers({
      "Content-Type": responseType,
      "Content-Length": String(responseSize),
      "Cache-Control": "private, no-cache, max-age=0, must-revalidate",
      ETag: etag,
      "Last-Modified": new Date(asset.updatedAt).toUTCString(),
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    });

    if (request.headers.get("if-none-match") === headers.get("ETag")) {
      return new Response(null, { status: 304, headers });
    }

    if (headOnly) return new Response(null, { status: 200, headers });

    const stream = createReadStream(filePath);
    return new Response(
      Readable.toWeb(stream) as ReadableStream<Uint8Array>,
      { status: 200, headers },
    );
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) return new Response(null, { status: 404 });
    return apiError(error);
  }
};

export async function GET(request: Request, context: RouteContext) {
  return createMediaResponse(request, context);
}

export async function HEAD(request: Request, context: RouteContext) {
  return createMediaResponse(request, context, true);
}

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const { assetId } = await context.params;
    const cleanup = await deleteUnusedMediaAssets([assetId]);
    if (cleanup.skipped.length > 0) {
      return Response.json(
        { ok: false, message: "Không thể xóa ảnh đang được sản phẩm sử dụng" },
        { status: 409 },
      );
    }
    if (cleanup.failed.length > 0) {
      return Response.json({ ok: false, cleanup }, { status: 502 });
    }
    return Response.json({ ok: true, cleanup });
  } catch (error) {
    return apiError(error, 400);
  }
}
