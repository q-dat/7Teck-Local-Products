import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import {
  invalidateServerImageCacheManifest,
  resolveCachedServerImageVariant,
  SERVER_IMAGE_CACHE_VARIANTS,
  type ServerImageCacheVariant,
} from "@/lib/server-image-cache";
import {
  deleteServerImageFiles,
  resolveServerImageFilePath,
  ServerImageStorageError,
} from "@/lib/server-images";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

type RouteContext = {
  params: Promise<{ fileName: string }>;
};

const getStorageDirectory = (request: Request): string | null =>
  new URL(request.url).searchParams.get("directory");

const parseVariant = (request: Request): ServerImageCacheVariant | null => {
  const searchParams = new URL(request.url).searchParams;

  // Reject the removed transform API instead of silently serving the original.
  if (searchParams.has("transform")) {
    throw new Error("Image transforms are disabled. Use a predefined variant.");
  }

  const variantValue = searchParams.get("variant");

  if (variantValue === null || variantValue === "original") {
    return null;
  }

  if (Object.hasOwn(SERVER_IMAGE_CACHE_VARIANTS, variantValue)) {
    return variantValue as ServerImageCacheVariant;
  }

  throw new Error(
    "Invalid image variant. Supported variants: tiny, thumb, card, preview, album.",
  );
};

const isMissingFileError = (error: unknown): boolean =>
  Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT",
  );

const getErrorResponse = (error: unknown): Response => {
  if (error instanceof ServerImageStorageError) {
    return new Response(error.message, { status: 400 });
  }

  if (isMissingFileError(error)) {
    return new Response("Image or cached variant not found", { status: 404 });
  }

  if (
    error instanceof Error &&
    error.message.startsWith("Invalid image variant")
  ) {
    return new Response(error.message, { status: 400 });
  }

  if (
    error instanceof Error &&
    error.message.startsWith("Image transforms are disabled")
  ) {
    return new Response(error.message, { status: 400 });
  }

  return new Response("Unable to access server image", { status: 500 });
};

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const variant = parseVariant(request);
    const { fileName: imageId } = await context.params;
    const storageDirectory = getStorageDirectory(request);

    const originalPath = await resolveServerImageFilePath(
      imageId,
      storageDirectory,
    );

    const responsePath = variant
      ? await resolveCachedServerImageVariant(imageId, variant)
      : originalPath;

    const responseStream = createReadStream(responsePath);

    return new Response(Readable.toWeb(responseStream) as ReadableStream, {
      headers: {
        "Content-Type": variant
          ? "image/webp"
          : MIME_TYPES[path.extname(imageId).toLowerCase()] ||
            "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return getErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const { fileName: imageId } = await context.params;
    const storageDirectory = getStorageDirectory(request);

    const originalPath = await resolveServerImageFilePath(
      imageId,
      storageDirectory,
    );

    await invalidateServerImageCacheManifest(imageId);
    await deleteServerImageFiles(
      [{ id: path.basename(originalPath) }],
      storageDirectory,
    );

    return Response.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return getErrorResponse(error);
  }
}
