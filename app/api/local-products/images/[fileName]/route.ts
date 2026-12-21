import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import sharp from "sharp";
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

const UI_IMAGE_VARIANTS = {
  tiny: { width: 96, height: 96 },
  thumb: { width: 240, height: 240 },
  card: { width: 480, height: 480 },
  preview: { width: 640, height: 640 },
  album: { width: 1280, height: 1280 },
} as const;

type UiImageVariant = keyof typeof UI_IMAGE_VARIANTS;

type ImageTransform = {
  width: number | null;
  height: number | null;
  cacheKey: string;
};

type ImageResponseTransform =
  | { kind: "preset"; variant: UiImageVariant }
  | { kind: "temporary"; transform: ImageTransform }
  | null;

type RouteContext = {
  params: Promise<{ fileName: string }>;
};

const getStorageDirectory = (request: Request): string | null =>
  new URL(request.url).searchParams.get("directory");

const parseDimension = (value: string): number | null => {
  if (value === "auto") return null;
  if (!/^\d{1,4}$/.test(value)) throw new Error("invalid-transform");

  const dimension = Number(value);
  if (!Number.isInteger(dimension) || dimension < 16 || dimension > 2560) {
    throw new Error("invalid-transform");
  }

  return dimension;
};

const createImageTransform = (
  width: number | null,
  height: number | null,
): ImageTransform => {
  if (width === null && height === null) throw new Error("invalid-transform");

  return {
    width,
    height,
    cacheKey: `w${width ?? "auto"}_h${height ?? "auto"}`,
  };
};

const parseImageTransform = (request: Request): ImageResponseTransform => {
  const searchParams = new URL(request.url).searchParams;
  const transformValue = searchParams.get("transform");
  const variantValue = searchParams.get("variant");

  if (transformValue !== null && variantValue !== null) {
    throw new Error("invalid-transform");
  }

  if (variantValue !== null && variantValue !== "original") {
    if (Object.hasOwn(UI_IMAGE_VARIANTS, variantValue)) {
      return {
        kind: "preset",
        variant: variantValue as UiImageVariant,
      };
    }
    throw new Error("invalid-transform");
  }

  // Compatibility: old thumb/preview links continue to work as fixed presets.
  if (variantValue === "original" || variantValue === null) {
    if (transformValue === null) return null;
  }

  if (transformValue === null) return null;

  const tokens = transformValue
    .split(",")
    .map((token) => token.trim().toLowerCase());

  if (
    tokens.length < 1 ||
    tokens.length > 2 ||
    tokens.some((token) => !token)
  ) {
    throw new Error("invalid-transform");
  }

  let width: number | null = null;
  let height: number | null = null;
  let hasWidth = false;
  let hasHeight = false;

  for (const token of tokens) {
    const widthMatch = token.match(/^w_(auto|\d{1,4})$/);
    const heightMatch = token.match(/^h_(auto|\d{1,4})$/);

    if (widthMatch && !hasWidth) {
      width = parseDimension(widthMatch[1]);
      hasWidth = true;
      continue;
    }

    if (heightMatch && !hasHeight) {
      height = parseDimension(heightMatch[1]);
      hasHeight = true;
      continue;
    }

    throw new Error("invalid-transform");
  }

  return {
    kind: "temporary",
    transform: createImageTransform(width, height),
  };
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
    return new Response("Image not found", { status: 404 });
  }

  return new Response("Unable to access server image", { status: 500 });
};

const ensurePresetFile = async (
  sourcePath: string,
  imageId: string,
  variant: UiImageVariant,
): Promise<string> => {
  const variantDirectory = path.join(path.dirname(sourcePath), ".variants");
  const variantPath = path.join(variantDirectory, `${imageId}.${variant}.webp`);

  await mkdir(variantDirectory, { recursive: true });

  try {
    await access(variantPath);
    return variantPath;
  } catch (error) {
    if (!isMissingFileError(error)) throw error;
  }

  const dimensions = UI_IMAGE_VARIANTS[variant];
  const temporaryPath = `${variantPath}.${randomUUID()}.tmp.webp`;

  try {
    await sharp(sourcePath)
      .rotate()
      .resize({
        width: dimensions.width,
        height: dimensions.height,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 80, effort: 4 })
      .toFile(temporaryPath);

    try {
      await rename(temporaryPath, variantPath);
    } catch (error) {
      // Another request may have atomically created this same preset.
      try {
        await access(variantPath);
      } catch {
        throw error;
      }
    }
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }

  return variantPath;
};

const createTemporaryVariantResponse = async (
  sourcePath: string,
  transform: ImageTransform,
): Promise<Response> => {
  const imageBuffer = await sharp(sourcePath)
    .rotate()
    .resize({
      ...(transform.width === null ? {} : { width: transform.width }),
      ...(transform.height === null ? {} : { height: transform.height }),
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 80, effort: 4 })
    .toBuffer();

  return new Response(new Uint8Array(imageBuffer), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(imageBuffer.byteLength),
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
};

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    let responseTransform: ImageResponseTransform;

    try {
      responseTransform = parseImageTransform(request);
    } catch {
      return new Response(
        "Invalid image variant or transform. Supported variants: tiny, thumb, card, preview, album.",
        { status: 400 },
      );
    }

    const { fileName: imageId } = await context.params;
    const storageDirectory = getStorageDirectory(request);
    const originalPath = await resolveServerImageFilePath(
      imageId,
      storageDirectory,
    );

    if (responseTransform?.kind === "temporary") {
      return await createTemporaryVariantResponse(
        originalPath,
        responseTransform.transform,
      );
    }

    const responsePath =
      responseTransform?.kind === "preset"
        ? await ensurePresetFile(
            originalPath,
            imageId,
            responseTransform.variant,
          )
        : originalPath;

    const responseStream = createReadStream(responsePath);

    return new Response(Readable.toWeb(responseStream) as ReadableStream, {
      headers: {
        "Content-Type":
          responseTransform?.kind === "preset"
            ? "image/webp"
            : MIME_TYPES[path.extname(imageId).toLowerCase()] ||
              "application/octet-stream",
        "Cache-Control":
          responseTransform?.kind === "preset" || responseTransform === null
            ? "public, max-age=31536000, immutable"
            : "no-store",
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
