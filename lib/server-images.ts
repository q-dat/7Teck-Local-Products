import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export class ServerImageStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServerImageStorageError";
  }
}

export type ServerImageFileReference = {
  id?: unknown;
  url?: unknown;
};

type StoredServerImageConfig = {
  version: 1;
  directory: string;
};

const CONFIG_DIRECTORY = path.join(homedir(), ".7teck");
const CONFIG_FILE = path.join(CONFIG_DIRECTORY, "server-image-storage.json");
let cachedStorageDirectory: string | null | undefined;

const isNodeErrorCode = (error: unknown, code: string): boolean =>
  Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === code,
  );

const resolveStorageDirectory = (value: unknown): string => {
  if (typeof value !== "string" || !value.trim()) {
    throw new ServerImageStorageError(
      "Chưa cấu hình thư mục lưu ảnh trên máy chủ. Hãy mở LocalPage trên máy chạy Next.js và truy cập kho ảnh một lần để đăng ký đường dẫn.",
    );
  }

  const candidate = value.trim();
  if (!path.isAbsolute(candidate)) {
    throw new ServerImageStorageError(
      "Đường dẫn kho ảnh phải là đường dẫn tuyệt đối trên máy chạy Next.js.",
    );
  }

  const directory = path.resolve(candidate);
  const projectDirectory = path.resolve(process.cwd());
  const isWithin = (parent: string, child: string): boolean => {
    const relative = path.relative(parent, child);
    return (
      relative === "" ||
      (relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative))
    );
  };

  if (
    isWithin(projectDirectory, directory) ||
    isWithin(directory, projectDirectory)
  ) {
    throw new ServerImageStorageError(
      "Kho ảnh phải nằm ngoài thư mục source của 7Teck Local.",
    );
  }

  if (process.platform === "win32") {
    const projectRoot = path.parse(projectDirectory).root.toLowerCase();
    const storageRoot = path.parse(directory).root.toLowerCase();
    if (projectRoot === storageRoot) {
      throw new ServerImageStorageError(
        "Kho ảnh phải nằm trên ổ đĩa khác với ổ chứa source 7Teck Local.",
      );
    }
  }

  return directory;
};

const readStoredStorageDirectory = async (): Promise<string | null> => {
  if (cachedStorageDirectory !== undefined) return cachedStorageDirectory;

  try {
    const content = await readFile(CONFIG_FILE, "utf8");
    const parsed: unknown = JSON.parse(content);

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      parsed.version !== 1 ||
      !("directory" in parsed)
    ) {
      throw new ServerImageStorageError(
        "Cấu hình kho ảnh trên máy chủ không hợp lệ. Hãy đăng ký lại đường dẫn kho ảnh.",
      );
    }

    cachedStorageDirectory = resolveStorageDirectory(parsed.directory);
    return cachedStorageDirectory;
  } catch (error) {
    if (isNodeErrorCode(error, "ENOENT")) {
      cachedStorageDirectory = null;
      return null;
    }
    if (error instanceof ServerImageStorageError) throw error;
    if (error instanceof SyntaxError) {
      throw new ServerImageStorageError(
        "File cấu hình kho ảnh bị lỗi JSON. Hãy đăng ký lại đường dẫn kho ảnh.",
      );
    }
    throw error;
  }
};

const persistStorageDirectory = async (directory: string): Promise<void> => {
  await mkdir(CONFIG_DIRECTORY, { recursive: true });

  const temporaryFile = `${CONFIG_FILE}.${randomUUID()}.tmp`;
  const payload: StoredServerImageConfig = {
    version: 1,
    directory,
  };

  try {
    await writeFile(temporaryFile, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      flag: "wx",
    });
    await rename(temporaryFile, CONFIG_FILE);
    cachedStorageDirectory = directory;
  } catch (error) {
    await unlink(temporaryFile).catch(() => undefined);

    // Concurrent first requests may try to register the same directory.
    const existingDirectory = await readStoredStorageDirectory().catch(
      () => null,
    );
    if (existingDirectory === directory) return;
    throw error;
  }
};

const ensureDirectoryExists = async (directory: string): Promise<void> => {
  const volumeRoot = path.parse(directory).root;

  try {
    await access(volumeRoot);
    await mkdir(directory, { recursive: true });
    await access(directory);
  } catch {
    throw new ServerImageStorageError(
      "Không thể truy cập ổ đĩa hoặc tạo thư mục lưu ảnh. Hãy kiểm tra ổ cứng ngoài đã kết nối.",
    );
  }
};

const getExistingStorageDirectory = async (
  legacyValue?: unknown,
): Promise<string> => {
  // Once registered, the server-side directory is authoritative. Client
  // query parameters are ignored so another client cannot redirect file IO.
  const configuredDirectory = await readStoredStorageDirectory();
  if (configuredDirectory) {
    try {
      await access(configuredDirectory);
    } catch {
      throw new ServerImageStorageError(
        "Không thể truy cập thư mục ảnh đã cấu hình. Hãy kiểm tra ổ cứng ngoài.",
      );
    }
    return configuredDirectory;
  }

  // Backward compatibility: the first legacy URL/upload containing
  // directory=D:\\... bootstraps the shared server configuration.
  const legacyDirectory = resolveStorageDirectory(legacyValue);
  try {
    await access(legacyDirectory);
  } catch {
    throw new ServerImageStorageError(
      "Không thể truy cập thư mục ảnh đã cấu hình. Hãy kiểm tra ổ cứng ngoài.",
    );
  }

  await persistStorageDirectory(legacyDirectory);
  return legacyDirectory;
};

/**
 * Resolve the shared directory for uploads. A saved server configuration
 * always wins over stale directory values sent by individual browsers.
 * When no setting exists yet, the valid legacy upload value is saved once.
 */
export const ensureServerImageStorageDirectory = async (
  legacyValue?: unknown,
): Promise<string> => {
  const configuredDirectory = await readStoredStorageDirectory();
  if (configuredDirectory) {
    await ensureDirectoryExists(configuredDirectory);
    return configuredDirectory;
  }

  const directory = resolveStorageDirectory(legacyValue);
  await ensureDirectoryExists(directory);
  await persistStorageDirectory(directory);
  return directory;
};

/** Reads the configured directory for the trusted local settings UI. */
export const getConfiguredServerImageStorageDirectory = async (): Promise<string | null> =>
  readStoredStorageDirectory();

/** Returns the configured shared image directory without accepting client paths. */
export const getServerImageStorageDirectory = async (): Promise<string> => {
  const directory = await readStoredStorageDirectory();
  if (!directory) {
    throw new ServerImageStorageError(
      "Chưa cấu hình thư mục ảnh trên máy chủ. Hãy lưu đường dẫn D:/data trong phần cài đặt LocalPage.",
    );
  }

  try {
    await access(directory);
  } catch {
    throw new ServerImageStorageError(
      "Không thể truy cập thư mục ảnh đã cấu hình. Hãy kiểm tra ổ D:.",
    );
  }

  return directory;
};

/** Explicit server-side configuration setter for the LocalPage config API. */
export const setServerImageStorageDirectory = async (
  value: unknown,
): Promise<string> => {
  const directory = resolveStorageDirectory(value);
  await ensureDirectoryExists(directory);
  await persistStorageDirectory(directory);
  return directory;
};

/** Removes only the setting; image files and transformed variants are untouched. */
export const clearServerImageStorageDirectory = async (): Promise<void> => {
  await unlink(CONFIG_FILE).catch((error: unknown) => {
    if (!isNodeErrorCode(error, "ENOENT")) throw error;
  });
  cachedStorageDirectory = null;
};

const getStoredFileName = (image: ServerImageFileReference): string | null => {
  const candidates = [image.url, image.id];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const match = candidate.match(
      /(?:^|\/)([a-f0-9-]+\.(?:jpg|jpeg|png|webp|gif|avif))$/i,
    );
    if (match) return match[1];
  }
  return null;
};

export const resolveServerImageFilePath = async (
  imageId: string,
  legacyStorageDirectory?: unknown,
): Promise<string> => {
  if (!/^[a-f0-9-]+\.(?:jpg|jpeg|png|webp|gif|avif)$/i.test(imageId)) {
    throw new ServerImageStorageError("Mã ảnh server không hợp lệ.");
  }

  const directory = await getExistingStorageDirectory(legacyStorageDirectory);
  const filePath = path.resolve(directory, imageId);

  if (path.dirname(filePath) !== directory) {
    throw new ServerImageStorageError("Đường dẫn ảnh server không hợp lệ.");
  }

  await access(filePath);
  return filePath;
};

export const deleteServerImageOriginalFile = async (
  imageId: string,
  legacyStorageDirectory?: unknown,
): Promise<void> => {
  const originalPath = await resolveServerImageFilePath(
    imageId,
    legacyStorageDirectory,
  );
  await unlink(originalPath).catch((error: unknown) => {
    if (!isNodeErrorCode(error, "ENOENT")) throw error;
  });
};

export const deleteServerImageFiles = async (
  images: ServerImageFileReference[],
  legacyStorageDirectory?: unknown,
): Promise<void> => {
  const fileNames = Array.from(
    new Set(
      images.flatMap((image) => {
        const fileName = getStoredFileName(image);
        return fileName ? [fileName] : [];
      }),
    ),
  );

  if (fileNames.length === 0) return;

  const directory = await getExistingStorageDirectory(legacyStorageDirectory);
  const variantDirectory = path.resolve(directory, ".variants");
  const variantEntries = await readdir(variantDirectory, {
    withFileTypes: true,
  }).catch((error: unknown) => {
    if (isNodeErrorCode(error, "ENOENT")) return [];
    throw error;
  });

  const filesToDelete = fileNames.flatMap((fileName) => {
    const originalPath = path.resolve(directory, fileName);
    if (path.dirname(originalPath) !== directory) return [];

    const cachedVariants = variantEntries
      .filter(
        (entry) =>
          entry.isFile() &&
          entry.name.startsWith(`${fileName}.`) &&
          entry.name.endsWith(".webp"),
      )
      .map((entry) => path.resolve(variantDirectory, entry.name))
      .filter((filePath) => path.dirname(filePath) === variantDirectory);

    return [originalPath, ...cachedVariants];
  });

  await Promise.all(
    filesToDelete.map(async (filePath) => {
      await unlink(filePath).catch((error: unknown) => {
        if (isNodeErrorCode(error, "ENOENT")) return;
        throw error;
      });
    }),
  );
};
