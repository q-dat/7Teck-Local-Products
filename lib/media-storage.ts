import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import ProductModel from "@/models/Product";
import { connectMongo } from "@/lib/mongodb";
import MediaAssetModel from "@/models/MediaAsset";

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

const MAX_IMAGE_BYTES = Number(process.env.LOCAL_IMAGE_MAX_BYTES || 20 * 1024 * 1024);
const ASSET_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type StoredMediaImage = {
  id: string;
  assetId: string;
  name: string;
  dataUrl: string;
  size: number;
  type: string;
  createdAt: string;
  publicId: string;
  version: number;
};

export const isMediaAssetId = (value: unknown): value is string =>
  typeof value === "string" && ASSET_ID_PATTERN.test(value);

export const getMediaAssetUrl = (assetId: string): string =>
  `/api/local-products/media/${encodeURIComponent(assetId)}`;

export const isLocalMediaUrl = (value: unknown, assetId: string): value is string =>
  typeof value === "string" && value === getMediaAssetUrl(assetId);

export const getMediaStorageDirectory = (): string =>
  path.resolve(
    process.env.LOCAL_IMAGE_STORAGE_DIR?.trim() ||
      path.join(process.cwd(), "data", "images"),
  );

export const getMediaStoragePath = (storageKey: string): string => {
  if (!/^[0-9a-f-]{36}\.(?:jpg|png|webp|gif|avif)$/iu.test(storageKey)) {
    throw new Error("Đường dẫn ảnh không hợp lệ");
  }
  return path.join(getMediaStorageDirectory(), storageKey);
};

const detectImageMimeType = (buffer: Buffer): string | null => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) return "image/png";
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) return "image/webp";
  if (buffer.length >= 6 && /^GIF8[79]a$/u.test(buffer.toString("ascii", 0, 6))) {
    return "image/gif";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 4, 8) === "ftyp" &&
    /^(?:avif|avis)$/u.test(buffer.toString("ascii", 8, 12))
  ) return "image/avif";
  return null;
};

export const storeMediaFile = async (file: File): Promise<StoredMediaImage> => {
  await connectMongo();
  if (!Number.isFinite(MAX_IMAGE_BYTES) || MAX_IMAGE_BYTES <= 0) {
    throw new Error("LOCAL_IMAGE_MAX_BYTES không hợp lệ");
  }
  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    throw new Error(`Ảnh vượt giới hạn ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB`);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const mimeType = detectImageMimeType(buffer);
  if (!mimeType) throw new Error("Tệp tải lên không phải ảnh hợp lệ");
  const imageMetadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
  if (!imageMetadata.width || !imageMetadata.height) {
    throw new Error("Không thể đọc kích thước ảnh tải lên");
  }

  const assetId = randomUUID();
  const extension = MIME_EXTENSIONS[mimeType];
  const storageKey = `${assetId}.${extension}`;
  const directory = getMediaStorageDirectory();
  const targetPath = getMediaStoragePath(storageKey);
  const temporaryPath = `${targetPath}.tmp`;
  const now = new Date().toISOString();

  await mkdir(directory, { recursive: true });
  try {
    await writeFile(temporaryPath, buffer, { flag: "wx" });
    await rename(temporaryPath, targetPath);
    await MediaAssetModel.create({
      assetId,
      storageKey,
      name: path.basename(file.name || `image.${extension}`).slice(0, 240),
      mimeType,
      size: buffer.byteLength,
      sha256: createHash("sha256").update(buffer).digest("hex"),
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    await Promise.all([
      unlink(temporaryPath).catch(() => undefined),
      unlink(targetPath).catch(() => undefined),
    ]);
    throw error;
  }

  return {
    id: assetId,
    assetId,
    name: path.basename(file.name || `image.${extension}`).slice(0, 240),
    dataUrl: getMediaAssetUrl(assetId),
    size: buffer.byteLength,
    type: mimeType,
    createdAt: now,
    publicId: "",
    version: 1,
  };
};

export const getStoredMediaAsset = async (assetId: string) => {
  if (!isMediaAssetId(assetId)) return null;
  await connectMongo();
  return MediaAssetModel.findOne({ assetId }).lean();
};

export const ensureMediaThumbnail = async (
  assetId: string,
  storageKey: string,
  requestedWidth: number,
): Promise<string> => {
  if (!isMediaAssetId(assetId)) throw new Error("Asset ID không hợp lệ");
  const width = Math.min(1920, Math.max(64, Math.round(requestedWidth)));
  const thumbnailDirectory = path.join(getMediaStorageDirectory(), ".thumbnails");
  const thumbnailPath = path.join(thumbnailDirectory, `${assetId}-${width}.webp`);
  await mkdir(thumbnailDirectory, { recursive: true });

  try {
    await stat(thumbnailPath);
    return thumbnailPath;
  } catch (error) {
    if (
      !error ||
      typeof error !== "object" ||
      !("code" in error) ||
      error.code !== "ENOENT"
    ) throw error;
  }

  const temporaryPath = `${thumbnailPath}.${randomUUID()}.tmp.webp`;
  try {
    await sharp(getMediaStoragePath(storageKey), { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toFile(temporaryPath);
    await rename(temporaryPath, thumbnailPath).catch(async (error: unknown) => {
      const existingThumbnail = await stat(thumbnailPath).catch(() => null);
      if (!existingThumbnail) throw error;
      await unlink(temporaryPath).catch(() => undefined);
    });
    return thumbnailPath;
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
};


export type MediaCleanupResult = {
  deleted: string[];
  skipped: string[];
  failed: Array<{ assetId: string; message: string }>;
};

export const deleteUnusedMediaAssets = async (
  assetIds: string[],
): Promise<MediaCleanupResult> => {
  await connectMongo();
  const uniqueIds = [...new Set(assetIds.filter(isMediaAssetId))];
  const result: MediaCleanupResult = { deleted: [], skipped: [], failed: [] };

  for (const assetId of uniqueIds) {
    try {
      const attached = await ProductModel.exists({
        $or: [
          { "images.assetId": assetId },
          { "internalImages.assetId": assetId },
          { "posters.assetId": assetId },
        ],
      });
      if (attached) {
        result.skipped.push(assetId);
        continue;
      }

      const asset = await MediaAssetModel.findOne({ assetId }).lean();
      if (!asset) {
        result.deleted.push(assetId);
        continue;
      }

      const filePath = getMediaStoragePath(asset.storageKey);
      await unlink(filePath).catch((error: unknown) => {
        if (
          !error ||
          typeof error !== "object" ||
          !("code" in error) ||
          error.code !== "ENOENT"
        ) throw error;
      });
      const thumbnailDirectory = path.join(getMediaStorageDirectory(), ".thumbnails");
      const thumbnailFiles = await readdir(thumbnailDirectory).catch((error: unknown) => {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === "ENOENT"
        ) return [];
        throw error;
      });
      await Promise.all(
        thumbnailFiles
          .filter((fileName) => fileName.startsWith(`${assetId}-`) && fileName.endsWith(".webp"))
          .map((fileName) => unlink(path.join(thumbnailDirectory, fileName)).catch(() => undefined)),
      );
      await MediaAssetModel.deleteOne({ assetId });
      result.deleted.push(assetId);
    } catch (error) {
      result.failed.push({
        assetId,
        message: error instanceof Error ? error.message : "Không thể xóa ảnh",
      });
    }
  }

  return result;
};
