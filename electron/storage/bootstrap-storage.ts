import { app } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";

const STORAGE_DIRECTORY_NAME = "storage";
const BOOTSTRAP_CACHE_FILE_NAME = "bootstrap-cache.json";
const MAX_BOOTSTRAP_CACHE_BYTES = 128 * 1024 * 1024;

export type BootstrapCacheRecord = {
  version: 2;
  cachedAt: string;
  syncVersion: number;
  needsMongoIdentitySync: boolean;
  payload: {
    products: unknown[];
    settings?: unknown;
  };
};

const getBootstrapCachePath = (): string =>
  path.join(
    app.getPath("userData"),
    STORAGE_DIRECTORY_NAME,
    BOOTSTRAP_CACHE_FILE_NAME,
  );

const isBootstrapCacheRecord = (
  value: unknown,
): value is BootstrapCacheRecord => {
  if (!value || typeof value !== "object") return false;

  const record = value as Record<string, unknown>;
  const payload = record.payload;

  if (!payload || typeof payload !== "object") return false;

  const payloadRecord = payload as Record<string, unknown>;

  return (
    record.version === 2 &&
    typeof record.cachedAt === "string" &&
    typeof record.syncVersion === "number" &&
    Number.isSafeInteger(record.syncVersion) &&
    record.syncVersion >= 0 &&
    typeof record.needsMongoIdentitySync === "boolean" &&
    Array.isArray(payloadRecord.products)
  );
};

export const readBootstrapCache = async (): Promise<unknown | null> => {
  const filePath = getBootstrapCachePath();

  try {
    const fileStats = await fs.stat(filePath);

    if (fileStats.size > MAX_BOOTSTRAP_CACHE_BYTES) {
      throw new Error("Desktop bootstrap cache vượt quá giới hạn dung lượng");
    }

    const rawContent = await fs.readFile(filePath, "utf8");
    const parsedContent: unknown = JSON.parse(rawContent);

    if (!isBootstrapCacheRecord(parsedContent)) {
      throw new Error("Desktop bootstrap cache không đúng định dạng");
    }

    return parsedContent;
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }

    throw error;
  }
};

export const writeBootstrapCache = async (
  value: unknown,
): Promise<void> => {
  if (!isBootstrapCacheRecord(value)) {
    throw new Error("Dữ liệu bootstrap cache không hợp lệ");
  }

  const serializedContent = JSON.stringify(value);
  const contentSize = Buffer.byteLength(serializedContent, "utf8");

  if (contentSize > MAX_BOOTSTRAP_CACHE_BYTES) {
    throw new Error("Desktop bootstrap cache vượt quá giới hạn 128 MB");
  }

  const filePath = getBootstrapCachePath();
  const directoryPath = path.dirname(filePath);
  const temporaryFilePath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

  await fs.mkdir(directoryPath, { recursive: true });

  try {
    await fs.writeFile(temporaryFilePath, serializedContent, {
      encoding: "utf8",
      mode: 0o600,
    });
    await fs.rename(temporaryFilePath, filePath);
  } catch (error) {
    await fs.rm(temporaryFilePath, { force: true }).catch(() => undefined);
    throw error;
  }
};

export const clearBootstrapCache = async (): Promise<void> => {
  await fs.rm(getBootstrapCachePath(), { force: true });
};
