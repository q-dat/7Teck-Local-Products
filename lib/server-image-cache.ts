import { createHash, randomUUID } from "node:crypto";
import {
  access,
  copyFile,
  mkdir,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
  readFile,
} from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { getServerImageStorageDirectory } from "@/lib/server-images";

export const SERVER_IMAGE_CACHE_VARIANTS = {
  tiny: { width: 96, height: 96 },
  thumb: { width: 240, height: 240 },
  card: { width: 480, height: 480 },
  preview: { width: 640, height: 640 },
  album: { width: 1280, height: 1280 },
} as const;

export type ServerImageCacheVariant = keyof typeof SERVER_IMAGE_CACHE_VARIANTS;

type VariantFiles = Partial<Record<ServerImageCacheVariant, string>>;

type ManifestEntry = {
  relativePath: string;
  sourceSize: number;
  sourceMtimeMs: number;
  variants: VariantFiles;
};

type CacheManifest = {
  version: 1;
  updatedAt: string;
  entries: Record<string, ManifestEntry>;
  ids: Record<string, string | null>;
};

export type ImageCacheJobStatus = {
  state: "idle" | "running" | "completed" | "failed" | "cancelled";
  rootDirectory: string;
  scanned: number;
  total: number;
  processed: number;
  generated: number;
  reused: number;
  failed: number;
  currentFile: string;
  bytesWritten: number;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
};

type CacheRuntime = {
  manifest: CacheManifest | null;
  manifestDirectory: string | null;
  status: ImageCacheJobStatus;
  cancelRequested: boolean;
  running: boolean;
};

const RUNTIME_KEY = "__7TECK_SERVER_IMAGE_CACHE_RUNTIME__";
const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".avif",
]);
const MANIFEST_FILE = "manifest.json";
const PERSIST_EVERY = 10;

const globalRuntime = globalThis as typeof globalThis & {
  [RUNTIME_KEY]?: CacheRuntime;
};

const createIdleStatus = (): ImageCacheJobStatus => ({
  state: "idle",
  rootDirectory: "",
  scanned: 0,
  total: 0,
  processed: 0,
  generated: 0,
  reused: 0,
  failed: 0,
  currentFile: "",
  bytesWritten: 0,
  startedAt: null,
  completedAt: null,
  error: null,
});

const getRuntime = (): CacheRuntime => {
  const existing = globalRuntime[RUNTIME_KEY];
  if (existing) return existing;

  const runtime: CacheRuntime = {
    manifest: null,
    manifestDirectory: null,
    status: createIdleStatus(),
    cancelRequested: false,
    running: false,
  };
  globalRuntime[RUNTIME_KEY] = runtime;
  return runtime;
};

const getVariantDirectory = (rootDirectory: string): string =>
  path.join(rootDirectory, ".variants");

const getManifestPath = (rootDirectory: string): string =>
  path.join(getVariantDirectory(rootDirectory), MANIFEST_FILE);

const isMissingFile = (error: unknown): boolean =>
  Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT",
  );

const isAlreadyExists = (error: unknown): boolean =>
  Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "EEXIST",
  );

const isInside = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
};

const saveManifest = async (
  rootDirectory: string,
  manifest: CacheManifest,
): Promise<void> => {
  const directory = getVariantDirectory(rootDirectory);
  await mkdir(directory, { recursive: true });
  const target = getManifestPath(rootDirectory);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(manifest), {
      encoding: "utf8",
      flag: "wx",
    });
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
};

const loadManifest = async (rootDirectory: string): Promise<CacheManifest> => {
  const runtime = getRuntime();
  if (runtime.manifest && runtime.manifestDirectory === rootDirectory)
    return runtime.manifest;

  try {
    const raw = await readFile(getManifestPath(rootDirectory), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      parsed.version !== 1 ||
      !("entries" in parsed) ||
      typeof parsed.entries !== "object" ||
      parsed.entries === null ||
      !("ids" in parsed) ||
      typeof parsed.ids !== "object" ||
      parsed.ids === null
    ) {
      throw new Error(
        "Manifest cache ảnh không hợp lệ. Hãy chạy Image Cache Manager để tạo lại.",
      );
    }
    runtime.manifest = parsed as CacheManifest;
  } catch (error) {
    if (isMissingFile(error)) {
      throw new Error(
        "Chưa có manifest cache. Hãy chạy Image Cache Manager một lần.",
      );
    }
    throw error;
  }
  runtime.manifestDirectory = rootDirectory;
  return runtime.manifest;
};

const collectImageFiles = async (rootDirectory: string): Promise<string[]> => {
  const results: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (
        entry.name === ".variants" ||
        entry.name === "$RECYCLE.BIN" ||
        entry.name === "System Volume Information"
      )
        continue;
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (
        entry.isFile() &&
        IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      ) {
        results.push(fullPath);
      }
    }
  };
  await visit(rootDirectory);
  return results;
};

const createVariantFile = async (
  sourcePath: string,
  rootDirectory: string,
  relativePath: string,
  sourceSize: number,
  sourceMtimeMs: number,
  variant: ServerImageCacheVariant,
): Promise<{ fileName: string; bytes: number; reused: boolean }> => {
  // Include the source version in the name so changed originals create new files
  // instead of replacing previously generated cache files.
  const hash = createHash("sha256")
    .update(`${relativePath.toLowerCase()}\0${sourceSize}\0${sourceMtimeMs}`)
    .digest("hex")
    .slice(0, 20);
  const fileName = `${hash}.${variant}.webp`;
  const outputDirectory = getVariantDirectory(rootDirectory);
  const outputPath = path.join(outputDirectory, fileName);
  const temporaryPath = `${outputPath}.${randomUUID()}.tmp.webp`;
  await mkdir(outputDirectory, { recursive: true });

  try {
    try {
      const existingStats = await stat(outputPath);
      return { fileName, bytes: existingStats.size, reused: true };
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }

    const dimensions = SERVER_IMAGE_CACHE_VARIANTS[variant];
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

    // COPYFILE_EXCL guarantees that an existing cache file is never overwritten.
    try {
      await copyFile(temporaryPath, outputPath, constants.COPYFILE_EXCL);
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
      const existingStats = await stat(outputPath);
      return { fileName, bytes: existingStats.size, reused: true };
    }

    const outputStats = await stat(outputPath);
    return { fileName, bytes: outputStats.size, reused: false };
  } finally {
    // Only temporary work files are cleaned up; published cache files are append-only.
    await unlink(temporaryPath).catch(() => undefined);
  }
};

const createManifest = (): CacheManifest => ({
  version: 1,
  updatedAt: new Date().toISOString(),
  entries: {},
  ids: {},
});

const warmup = async (rootDirectory: string): Promise<void> => {
  const runtime = getRuntime();
  const status = runtime.status;
  const previousManifest = await loadManifest(rootDirectory).catch(() => null);
  // Preserve existing manifest entries. Warmup is additive and never removes cache records.
  const manifest: CacheManifest = previousManifest
    ? {
        ...previousManifest,
        entries: { ...previousManifest.entries },
        ids: { ...previousManifest.ids },
      }
    : createManifest();

  try {
    const files = await collectImageFiles(rootDirectory);
    status.total = files.length;
    status.scanned = files.length;

    const basenameCounts = new Map<string, number>();
    for (const filePath of files) {
      const id = path.basename(filePath);
      basenameCounts.set(id, (basenameCounts.get(id) ?? 0) + 1);
    }

    for (const sourcePath of files) {
      if (runtime.cancelRequested) break;
      const relativePath = path.relative(rootDirectory, sourcePath);
      const id = path.basename(sourcePath);
      status.currentFile = relativePath;
      try {
        const sourceStats = await stat(sourcePath);
        const existing = previousManifest?.entries[relativePath] ?? null;
        const isFresh =
          existing !== null &&
          existing.sourceSize === sourceStats.size &&
          existing.sourceMtimeMs === sourceStats.mtimeMs &&
          (await areVariantsPresent(rootDirectory, existing.variants));

        const entry: ManifestEntry =
          isFresh && existing
            ? existing
            : {
                relativePath,
                sourceSize: sourceStats.size,
                sourceMtimeMs: sourceStats.mtimeMs,
                variants: {},
              };

        if (isFresh) {
          status.reused += Object.keys(entry.variants).length;
        } else {
          for (const variant of Object.keys(
            SERVER_IMAGE_CACHE_VARIANTS,
          ) as ServerImageCacheVariant[]) {
            if (runtime.cancelRequested) break;
            const generated = await createVariantFile(
              sourcePath,
              rootDirectory,
              relativePath,
              sourceStats.size,
              sourceStats.mtimeMs,
              variant,
            );
            entry.variants[variant] = generated.fileName;
            if (generated.reused) status.reused += 1;
            else {
              status.generated += 1;
              status.bytesWritten += generated.bytes;
            }
          }
        }

        manifest.entries[relativePath] = entry;
        if (basenameCounts.get(id) === 1) manifest.ids[id] = relativePath;
        else manifest.ids[id] = null;
      } catch {
        status.failed += 1;
      }

      status.processed += 1;
      if (status.processed % PERSIST_EVERY === 0) {
        manifest.updatedAt = new Date().toISOString();
        await saveManifest(rootDirectory, manifest);
        runtime.manifest = manifest;
        runtime.manifestDirectory = rootDirectory;
      }
    }

    manifest.updatedAt = new Date().toISOString();
    await saveManifest(rootDirectory, manifest);
    runtime.manifest = manifest;
    runtime.manifestDirectory = rootDirectory;
    status.state = runtime.cancelRequested ? "cancelled" : "completed";
  } catch (error) {
    status.state = "failed";
    status.error =
      error instanceof Error ? error.message : "Không thể tạo cache ảnh.";
  } finally {
    status.currentFile = "";
    status.completedAt = new Date().toISOString();
    runtime.running = false;
    runtime.cancelRequested = false;
  }
};

const areVariantsPresent = async (
  rootDirectory: string,
  variants: VariantFiles,
): Promise<boolean> => {
  const required = Object.keys(
    SERVER_IMAGE_CACHE_VARIANTS,
  ) as ServerImageCacheVariant[];
  for (const variant of required) {
    const fileName = variants[variant];
    if (!fileName) return false;
    try {
      await access(path.join(getVariantDirectory(rootDirectory), fileName));
    } catch {
      return false;
    }
  }
  return true;
};

export const startServerImageCacheWarmup =
  async (): Promise<ImageCacheJobStatus> => {
    const runtime = getRuntime();
    if (runtime.running) return { ...runtime.status };

    const rootDirectory = await getServerImageStorageDirectory();
    await access(rootDirectory);
    runtime.running = true;
    runtime.cancelRequested = false;
    runtime.status = {
      ...createIdleStatus(),
      state: "running",
      rootDirectory,
      startedAt: new Date().toISOString(),
    };
    void warmup(rootDirectory);
    return { ...runtime.status };
  };

export const getServerImageCacheStatus = (): ImageCacheJobStatus => ({
  ...getRuntime().status,
});

export const cancelServerImageCacheWarmup = (): void => {
  const runtime = getRuntime();
  if (runtime.running) runtime.cancelRequested = true;
};

export const cacheServerImageFile = async (imageId: string): Promise<void> => {
  if (!/^[a-f0-9-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/i.test(imageId)) {
    throw new Error("Mã ảnh server không hợp lệ.");
  }

  const rootDirectory = await getServerImageStorageDirectory();
  const sourcePath = path.resolve(rootDirectory, imageId);
  if (
    !isInside(rootDirectory, sourcePath) ||
    path.dirname(sourcePath) !== rootDirectory
  ) {
    throw new Error("Đường dẫn ảnh server không hợp lệ.");
  }

  const sourceStats = await stat(sourcePath);
  const relativePath = path.basename(sourcePath);
  const runtime = getRuntime();
  const manifest = await loadManifest(rootDirectory).catch((error: unknown) => {
    if (
      error instanceof Error &&
      error.message.startsWith("Chưa có manifest cache")
    ) {
      return createManifest();
    }
    throw error;
  });
  const entry: ManifestEntry = {
    relativePath,
    sourceSize: sourceStats.size,
    sourceMtimeMs: sourceStats.mtimeMs,
    variants: {},
  };

  for (const variant of Object.keys(
    SERVER_IMAGE_CACHE_VARIANTS,
  ) as ServerImageCacheVariant[]) {
    const generated = await createVariantFile(
      sourcePath,
      rootDirectory,
      relativePath,
      sourceStats.size,
      sourceStats.mtimeMs,
      variant,
    );
    entry.variants[variant] = generated.fileName;
  }

  manifest.entries[relativePath] = entry;
  manifest.ids[imageId] = relativePath;
  manifest.updatedAt = new Date().toISOString();
  await saveManifest(rootDirectory, manifest);
  runtime.manifest = manifest;
  runtime.manifestDirectory = rootDirectory;
};

export const resolveCachedServerImageVariant = async (
  imageId: string,
  variant: ServerImageCacheVariant,
): Promise<string> => {
  if (!/^[a-f0-9-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/i.test(imageId)) {
    throw new Error("Mã ảnh server không hợp lệ.");
  }

  const rootDirectory = await getServerImageStorageDirectory();
  const manifest = await loadManifest(rootDirectory);
  const relativePath = manifest.ids[imageId];
  if (!relativePath) {
    throw new Error(
      relativePath === null
        ? "Tên ảnh bị trùng trong các thư mục con; hãy đặt tên file duy nhất để dùng URL hiện tại."
        : "Ảnh chưa có cache. Hãy chạy Image Cache Manager.",
    );
  }

  const entry = manifest.entries[relativePath];
  const fileName = entry?.variants[variant];
  if (!fileName || path.basename(fileName) !== fileName) {
    throw new Error("Ảnh đang chờ tạo variants hoặc cache chưa sẵn sàng.");
  }

  const variantPath = path.resolve(
    getVariantDirectory(rootDirectory),
    fileName,
  );
  if (!isInside(getVariantDirectory(rootDirectory), variantPath)) {
    throw new Error("Đường dẫn cache không hợp lệ.");
  }
  await access(variantPath);
  return variantPath;
};

export const invalidateServerImageCacheManifest = async (
  _imageId: string,
): Promise<void> => {
  // Cache storage is intentionally append-only. Image deletion must not remove
  // cached variants or manifest records; the owner manages cache cleanup manually.
};

export const preloadServerImageCacheManifest = async (): Promise<void> => {
  try {
    const rootDirectory = await getServerImageStorageDirectory();
    await loadManifest(rootDirectory);
  } catch {
    // A missing manifest is expected before the first Image Cache Manager run.
  }
};

export const getServerImageCacheSummary = async (): Promise<{
  ready: boolean;
  cachedImages: number;
  manifestUpdatedAt: string | null;
}> => {
  const rootDirectory = await getServerImageStorageDirectory();
  try {
    const manifest = await loadManifest(rootDirectory);
    return {
      ready: true,
      cachedImages: Object.keys(manifest.entries).length,
      manifestUpdatedAt: manifest.updatedAt,
    };
  } catch {
    return { ready: false, cachedImages: 0, manifestUpdatedAt: null };
  }
};
