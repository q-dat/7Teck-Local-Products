import { writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { apiError, jsonNoStore } from "@/lib/http";
import { connectMongo } from "@/lib/mongodb";
import {
  ensureServerImageStorageDirectory,
  ServerImageStorageError,
} from "@/lib/server-images";
import { runWithSyncChange } from "@/lib/sync";
import ProductModel from "@/models/Product";
import { Types } from "mongoose";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const CLOUDINARY_HOSTNAME = "res.cloudinary.com";
const IMAGE_MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};
const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

type MigrationField = "images" | "internalImages" | "posters";

type CloudinarySourceEntry = {
  id: string;
  publicId: string;
  url: string;
  field: MigrationField;
  createdAt: string;
  posterName?: string;
};

type ServerImageMigrationRecord = {
  id: string;
  url: string;
  size: number;
  type: string;
  createdAt: string;
  field: MigrationField;
  sourcePublicId?: string;
  sourceImageId?: string;
  posterName?: string;
};

type CreatedImageFile = {
  filePath: string;
  record: ServerImageMigrationRecord;
};

type MigrationRequestBody = {
  storageDirectory?: unknown;
  afterId?: unknown;
};

type ProductRecord = Record<string, unknown> & {
  _id: Types.ObjectId;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const getString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const isCloudinaryImageUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname.toLowerCase() === CLOUDINARY_HOSTNAME &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.pathname.includes("/image/upload/")
    );
  } catch {
    return false;
  }
};

const collectCloudinaryEntries = (
  product: Record<string, unknown>,
): CloudinarySourceEntry[] => {
  const entries: CloudinarySourceEntry[] = [];
  const groups: ReadonlyArray<{
    field: MigrationField;
    value: unknown;
    urlKey: "dataUrl" | "url";
  }> = [
    { field: "images", value: product.images, urlKey: "dataUrl" },
    {
      field: "internalImages",
      value: product.internalImages,
      urlKey: "dataUrl",
    },
    { field: "posters", value: product.posters, urlKey: "url" },
  ];

  for (const group of groups) {
    if (!Array.isArray(group.value)) continue;
    const items: unknown[] = group.value;

    for (const item of items) {
      if (!isRecord(item)) continue;

      const url = getString(item[group.urlKey]);
      if (!isCloudinaryImageUrl(url)) continue;

      const id = getString(item.id);
      const publicId = getString(item.publicId);
      if (!id && !publicId) continue;

      entries.push({
        id,
        publicId,
        url,
        field: group.field,
        createdAt: getString(item.createdAt) || new Date().toISOString(),
        ...(group.field === "posters" && getString(item.posterName)
          ? { posterName: getString(item.posterName) }
          : {}),
      });
    }
  }

  return entries;
};

const hasAlreadyMigrated = (
  serverImages: unknown,
  source: CloudinarySourceEntry,
): boolean => {
  if (!Array.isArray(serverImages)) return false;

  return serverImages.some((item: unknown) => {
    if (!isRecord(item) || item.field !== source.field) return false;

    if (source.publicId && item.sourcePublicId === source.publicId) {
      return true;
    }

    return Boolean(source.id) && item.sourceImageId === source.id;
  });
};

const getImageExtension = (
  contentType: string,
  sourceUrl: string,
): { extension: string; mimeType: string } => {
  const normalizedType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const knownExtension = IMAGE_MIME_EXTENSIONS[normalizedType];
  if (knownExtension) {
    return { extension: knownExtension, mimeType: normalizedType };
  }

  const sourceExtension = path
    .extname(new URL(sourceUrl).pathname)
    .toLowerCase();
  const fallbackMimeType = EXTENSION_MIME_TYPES[sourceExtension];
  if (fallbackMimeType) {
    return { extension: sourceExtension, mimeType: fallbackMimeType };
  }

  throw new Error("Cloudinary trả về định dạng ảnh không được hỗ trợ.");
};

const allocateServerImageFile = async (
  productId: string,
  extension: string,
  storageDirectory: string,
  buffer: Buffer,
): Promise<{ id: string; filePath: string }> => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result: unknown = await ProductModel.findOneAndUpdate(
      { _id: new Types.ObjectId(productId) },
      { $inc: { serverImageSequence: 1 } },
      {
        new: true,
        projection: { _id: 1, serverImageSequence: 1 },
      },
    ).lean();

    if (
      !isRecord(result) ||
      typeof result.serverImageSequence !== "number" ||
      !Number.isSafeInteger(result.serverImageSequence) ||
      result.serverImageSequence < 1
    ) {
      throw new Error("Không cấp được số thứ tự Server Images cho sản phẩm.");
    }

    const id = `${productId}-${String(result.serverImageSequence).padStart(3, "0")}${extension}`;
    const filePath = path.resolve(storageDirectory, id);
    if (path.dirname(filePath) !== storageDirectory) {
      throw new Error("Đường dẫn file Server Images không hợp lệ.");
    }

    try {
      await writeFile(filePath, buffer, { flag: "wx" });
      return { id, filePath };
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "EEXIST" &&
        attempt < 4
      ) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("Không thể tạo tên file Server Images duy nhất.");
};

const downloadCloudinaryImage = async (
  source: CloudinarySourceEntry,
): Promise<{ buffer: Buffer; extension: string; mimeType: string }> => {
  const response = await fetch(source.url, {
    method: "GET",
    cache: "no-store",
    redirect: "follow",
    signal: AbortSignal.timeout(45_000),
  });

  if (!response.ok) {
    throw new Error(`Cloudinary trả về HTTP ${response.status}.`);
  }

  if (!isCloudinaryImageUrl(response.url)) {
    throw new Error(
      "URL sau redirect không còn thuộc Cloudinary được cho phép.",
    );
  }

  const declaredSize = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredSize) && declaredSize > MAX_IMAGE_BYTES) {
    throw new Error("Ảnh vượt giới hạn 25 MB.");
  }

  const { extension, mimeType } = getImageExtension(
    response.headers.get("content-type") ?? "",
    response.url,
  );
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) {
    throw new Error("Cloudinary trả về file rỗng.");
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error("Ảnh vượt giới hạn 25 MB.");
  }

  return { buffer, extension, mimeType };
};

const cleanupCreatedFiles = async (
  files: CreatedImageFile[],
): Promise<void> => {
  await Promise.all(
    files.map((file) => unlink(file.filePath).catch(() => undefined)),
  );
};

export async function POST(request: Request): Promise<Response> {
  const createdFiles: CreatedImageFile[] = [];

  try {
    const body = (await request.json()) as MigrationRequestBody;
    const afterId = getString(body.afterId);

    if (afterId && !/^[a-f0-9]{24}$/i.test(afterId)) {
      return apiError(new Error("Cursor sản phẩm không hợp lệ."), 400);
    }

    const storageDirectory = await ensureServerImageStorageDirectory(
      body.storageDirectory,
    );

    await connectMongo();
    const totalProducts = afterId
      ? undefined
      : await ProductModel.countDocuments({});
    const filter = afterId ? { _id: { $gt: new Types.ObjectId(afterId) } } : {};

    const productResult: unknown = await ProductModel.findOne(filter)
      .select({
        _id: 1,
        name: 1,
        images: 1,
        internalImages: 1,
        posters: 1,
        serverImages: 1,
        serverImageSequence: 1,
      })
      .sort({ _id: 1 })
      .lean();

    if (
      !isRecord(productResult) ||
      !(productResult._id instanceof Types.ObjectId)
    ) {
      return jsonNoStore({
        ok: true,
        done: true,
        totalProducts,
        migratedImages: 0,
        skippedImages: 0,
        failedImages: 0,
        errors: [],
      });
    }

    const product = productResult as ProductRecord;
    const productId = product._id.toHexString();
    const productName = getString(product.name) || productId;
    const existingServerImages: unknown[] = Array.isArray(product.serverImages)
      ? product.serverImages
      : [];
    const sequencePattern = new RegExp(`^${productId}-(\\d+)\\.`);
    const sequenceFromImages = existingServerImages.reduce(
      (maximum: number, image: unknown) => {
        if (!isRecord(image) || typeof image.id !== "string") return maximum;
        const match = image.id.match(sequencePattern);
        return match ? Math.max(maximum, Number(match[1])) : maximum;
      },
      0,
    );
    const storedSequence =
      typeof product.serverImageSequence === "number"
        ? product.serverImageSequence
        : 0;
    const minimumSequence = Math.max(storedSequence, sequenceFromImages);
    if (minimumSequence > storedSequence) {
      await ProductModel.updateOne(
        { _id: product._id },
        { $max: { serverImageSequence: minimumSequence } },
      );
    }

    const sources = collectCloudinaryEntries(product);
    const migratedRecords: ServerImageMigrationRecord[] = [];
    const errors: string[] = [];
    let skippedImages = 0;
    let failedImages = 0;

    for (const source of sources) {
      if (hasAlreadyMigrated(product.serverImages, source)) {
        skippedImages += 1;
        continue;
      }

      try {
        const downloaded = await downloadCloudinaryImage(source);
        const allocated = await allocateServerImageFile(
          productId,
          downloaded.extension,
          storageDirectory,
          downloaded.buffer,
        );
        const record: ServerImageMigrationRecord = {
          id: allocated.id,
          url: `/api/local-products/images/${allocated.id}`,
          size: downloaded.buffer.byteLength,
          type: downloaded.mimeType,
          createdAt: source.createdAt,
          field: source.field,
          ...(source.publicId ? { sourcePublicId: source.publicId } : {}),
          ...(source.id ? { sourceImageId: source.id } : {}),
          ...(source.posterName ? { posterName: source.posterName } : {}),
        };

        const createdFile = { filePath: allocated.filePath, record };
        createdFiles.push(createdFile);
        migratedRecords.push(record);
      } catch (error) {
        failedImages += 1;
        const message =
          error instanceof Error
            ? error.message
            : "Không tải hoặc ghi được ảnh Cloudinary.";
        errors.push(
          `${source.field} · ${source.publicId || source.id}: ${message}`,
        );
      }
    }

    let persistedRecords: ServerImageMigrationRecord[] = [];
    if (migratedRecords.length > 0) {
      const { value, syncVersion } = await runWithSyncChange(
        {
          entity: "product",
          entityId: productId,
          operation: "upsert",
        },
        async (session) => {
          const latestProduct: unknown = await ProductModel.findById(
            product._id,
          )
            .session(session)
            .lean();

          if (!isRecord(latestProduct)) {
            throw new Error(
              "Không tìm thấy sản phẩm khi lưu metadata Server Images.",
            );
          }
          const latestServerImages: unknown[] = Array.isArray(
            latestProduct.serverImages,
          )
            ? latestProduct.serverImages
            : [];

          const toAppend = migratedRecords.filter(
            (candidate) =>
              !hasAlreadyMigrated(latestServerImages, {
                id: candidate.sourceImageId ?? "",
                publicId: candidate.sourcePublicId ?? "",
                url: "",
                field: candidate.field,
                createdAt: candidate.createdAt,
              }),
          );

          if (toAppend.length === 0) return [];

          await ProductModel.updateOne(
            { _id: product._id },
            {
              $push: { serverImages: { $each: toAppend } },
            },
            { session, runValidators: true },
          );

          return toAppend;
        },
      );

      persistedRecords = value;
      const persistedIds = new Set(persistedRecords.map((record) => record.id));
      const orphanedFiles = createdFiles.filter(
        (file) => !persistedIds.has(file.record.id),
      );
      await cleanupCreatedFiles(orphanedFiles);
      createdFiles.splice(
        0,
        createdFiles.length,
        ...createdFiles.filter((file) => persistedIds.has(file.record.id)),
      );

      if (persistedRecords.length > 0) {
        return jsonNoStore({
          ok: true,
          done: false,
          cursor: productId,
          productId,
          productName,
          totalProducts,
          migratedImages: persistedRecords.length,
          skippedImages,
          failedImages,
          errors,
          syncVersion,
        });
      }
    }

    return jsonNoStore({
      ok: true,
      done: false,
      cursor: productId,
      productId,
      productName,
      totalProducts,
      migratedImages: 0,
      skippedImages: skippedImages + migratedRecords.length,
      failedImages,
      errors,
    });
  } catch (error) {
    await cleanupCreatedFiles(createdFiles);
    return apiError(
      error,
      error instanceof ServerImageStorageError ? 400 : 500,
    );
  }
}
