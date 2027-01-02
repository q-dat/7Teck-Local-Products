import {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  type IpcMainInvokeEvent,
} from "electron";

import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { access, lstat, mkdir, readFile, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  clearBootstrapCache,
  readBootstrapCache,
  writeBootstrapCache,
} from "./storage/bootstrap-storage";

// ============================================================
// CONFIGURATION
// ============================================================

const APP_HOST = "127.0.0.1";
const DEVELOPMENT_URL = `http://${APP_HOST}:3000`;
const SERVER_START_TIMEOUT_MS = 90_000;
const SERVER_POLL_INTERVAL_MS = 300;

const STORAGE_READ_CHANNEL = "local-page:storage:read-bootstrap-cache";
const STORAGE_WRITE_CHANNEL = "local-page:storage:write-bootstrap-cache";
const STORAGE_CLEAR_CHANNEL = "local-page:storage:clear-bootstrap-cache";

const IMAGE_WRITE_FILE_CHANNEL = "local-page:images:write-file";
const IMAGE_CLOSE_SESSION_CHANNEL = "local-page:images:close-session";
const DRIVE_INFO_CHANNEL = "local-page:drive:info";
const DRIVE_SELECT_CHANNEL = "local-page:drive:select";
const SERVER_IMAGE_DIRECTORY_SELECT_CHANNEL = "local-page:server-images:select-directory";
const DRIVE_CLEAR_CHANNEL = "local-page:drive:clear";
const DRIVE_LIST_IMAGES_CHANNEL = "local-page:drive:list-images";
const DRIVE_MOVE_TO_TRASH_CHANNEL = "local-page:drive:move-to-trash";
const DRIVE_RESTORE_CHANNEL = "local-page:drive:restore";
const DRIVE_DELETE_TRASH_CHANNEL = "local-page:drive:delete-trash";
const IMAGE_CREATE_SESSION_CHANNEL = "local-page:images:create-session";
const IMAGE_WRITE_PATH_CHANNEL = "local-page:images:write-path";

const MAX_IMAGE_SIZE = 25 * 1024 * 1024;
const MAX_IMAGE_NAME_LENGTH = 255;
const DRIVE_CONFIG_FILE = "local-page-drive.json";
const LOCAL_IMAGE_TRASH_DIRECTORY_NAME = "_trash";
const LOCAL_IMAGE_EXTENSION_PATTERN = /\.(?:jpe?g|png|webp|heic|heif)$/iu;



// ============================================================
// TYPES
// ============================================================

interface ImageWriteSession {
  directory: string;
  ownerWebContentsId: number;
}

interface ImageWriteRequest {
  sessionId: string;
  fileName: string;
  data: Uint8Array;
}

interface ImagePathWriteRequest extends ImageWriteRequest {
  relativeDirectory: string;
  overwrite?: boolean;
}

interface StoredDriveConfig {
  rootPath: string;
  updatedAt: string;
}

interface ManagedImageRecord {
  name: string;
  size: number;
  lastModified: number;
}

interface ManagedImageSnapshot {
  active: ManagedImageRecord[];
  trash: ManagedImageRecord[];
}

interface ImageMoveResult {
  moved: number;
  failed: number;
}

// ============================================================
// GLOBAL STATE
// ============================================================

let mainWindow: BrowserWindow | null = null;
let nextServerProcess: ChildProcess | null = null;
let productionServerUrl: string | null = null;

const imageWriteSessions = new Map<string, ImageWriteSession>();

// ============================================================
// SECURITY
// ============================================================

const assertTrustedRenderer = (event: IpcMainInvokeEvent): void => {
  const senderUrl = event.senderFrame?.url ?? "";

  try {
    const parsedUrl = new URL(senderUrl);

    if (
      parsedUrl.protocol !== "http:" ||
      parsedUrl.hostname !== APP_HOST ||
      !parsedUrl.port
    ) {
      throw new Error();
    }
  } catch {
    throw new Error("Từ chối yêu cầu IPC từ nguồn không đáng tin cậy");
  }
};



const sanitizeManagedImageName = (value: unknown): string => {
  if (typeof value !== "string") throw new Error("Tên ảnh không hợp lệ");
  const name = path.basename(value);
  if (name !== value || !LOCAL_IMAGE_EXTENSION_PATTERN.test(name)) {
    throw new Error("Tên ảnh không hợp lệ");
  }
  return name;
};

const getDriveConfigPath = (): string =>
  path.join(app.getPath("userData"), DRIVE_CONFIG_FILE);

const normalizeRootPath = (value: string): string => {
  const resolved = path.resolve(value);
  const root = path.parse(resolved).root;
  if (process.platform === "win32" && path.resolve(root).toLowerCase() !== resolved.toLowerCase()) {
    throw new Error("Vui lòng chọn thư mục gốc của ổ đĩa, ví dụ D:\\");
  }
  return resolved;
};

const readStoredDriveConfig = async (): Promise<StoredDriveConfig | null> => {
  try {
    const raw = await readFile(getDriveConfigPath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Partial<StoredDriveConfig>;
    if (typeof candidate.rootPath !== "string") return null;
    return {
      rootPath: normalizeRootPath(candidate.rootPath),
      updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : "",
    };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    return null;
  }
};

const persistDriveConfig = async (rootPath: string): Promise<void> => {
  const normalizedRoot = normalizeRootPath(rootPath);
  const temporaryPath = `${getDriveConfigPath()}.tmp`;
  const payload: StoredDriveConfig = {
    rootPath: normalizedRoot,
    updatedAt: new Date().toISOString(),
  };
  await mkdir(path.dirname(temporaryPath), { recursive: true });
  await writeFile(temporaryPath, JSON.stringify(payload), "utf8");
  await rename(temporaryPath, getDriveConfigPath());
};

const selectServerImageDirectory = async (event: IpcMainInvokeEvent): Promise<string | null> => {
  const ownerWindow = BrowserWindow.fromWebContents(event.sender);
  if (!ownerWindow) throw new Error("Không tìm thấy cửa sổ LocalPage");

  const selection = await dialog.showOpenDialog(ownerWindow, {
    title: "Chọn thư mục lưu Server Images",
    buttonLabel: "Chọn thư mục này",
    properties: ["openDirectory", "createDirectory"],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;

  const directory = path.resolve(selection.filePaths[0]);
  const directoryStat = await stat(directory);
  if (!directoryStat.isDirectory()) {
    throw new Error("Đường dẫn đã chọn không phải thư mục hợp lệ.");
  }
  return directory;
};

const selectDriveRoot = async (event: IpcMainInvokeEvent): Promise<string | null> => {
  const ownerWindow = BrowserWindow.fromWebContents(event.sender);
  if (!ownerWindow) throw new Error("Không tìm thấy cửa sổ LocalPage");

  const selection = await dialog.showOpenDialog(ownerWindow, {
    title: "Chọn ổ đĩa lưu trữ LocalPage",
    buttonLabel: "Cấp quyền cho ổ đĩa này",
    properties: ["openDirectory"],
  });
  if (selection.canceled || !selection.filePaths[0]) return null;

  const rootPath = normalizeRootPath(selection.filePaths[0]);
  const rootStat = await stat(rootPath);
  if (!rootStat.isDirectory()) throw new Error("Đường dẫn đã chọn không phải ổ đĩa hợp lệ");
  await persistDriveConfig(rootPath);
  return rootPath;
};

const getConfiguredDriveRoot = async (): Promise<string> => {
  const config = await readStoredDriveConfig();
  if (!config) throw new Error("Chưa chọn ổ đĩa. Hãy chọn ổ đĩa trong mục Ảnh máy trước.");

  try {
    const rootStat = await stat(config.rootPath);
    if (!rootStat.isDirectory()) throw new Error("not-directory");
  } catch {
    throw new Error(`Không thể truy cập ${config.rootPath}. Hãy kết nối lại ổ đĩa hoặc chọn ổ đĩa khác.`);
  }
  return config.rootPath;
};

const resolveDrivePath = (rootPath: string, relativePath: string): string => {
  if (typeof relativePath !== "string" || path.isAbsolute(relativePath)) {
    throw new Error("Đường dẫn file không hợp lệ");
  }
  const segments = relativePath.split(/[\\/]+/u).filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === ".." || /[<>:"|?*\u0000-\u001f]/u.test(segment))) {
    throw new Error("Đường dẫn file không hợp lệ");
  }
  const resolved = path.resolve(rootPath, ...segments);
  const relative = path.relative(rootPath, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Từ chối truy cập bên ngoài ổ đĩa đã chọn");
  }
  return resolved;
};

const sanitizeGeneralFileName = (value: string): string => {
  const name = path.basename(value);
  if (!name || name !== value || name.length > MAX_IMAGE_NAME_LENGTH || /[<>:"/\\|?*\u0000-\u001f]/u.test(name) || /[. ]+$/u.test(name)) {
    throw new Error("Tên file không hợp lệ");
  }
  const stem = path.basename(name, path.extname(name));
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/iu.test(stem)) {
    throw new Error("Tên file không hợp lệ trên Windows");
  }
  return name;
};

const assertRealPathInsideDrive = async (rootPath: string, targetPath: string): Promise<void> => {
  const [realRoot, realTarget] = await Promise.all([realpath(rootPath), realpath(targetPath)]);
  const relative = path.relative(realRoot, realTarget);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Từ chối truy cập đường dẫn nằm ngoài ổ đĩa đã chọn");
  }
};

const listManagedImagesInDirectory = async (
  rootPath: string,
  directory: string,
): Promise<ManagedImageRecord[]> => {
  const records: ManagedImageRecord[] = [];
  let entries;
  try {
    await assertRealPathInsideDrive(rootPath, directory);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return records;
    throw error;
  }
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return records;
    throw error;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !LOCAL_IMAGE_EXTENSION_PATTERN.test(entry.name)) continue;
    try {
      const fileStat = await stat(path.join(directory, entry.name));
      records.push({ name: entry.name, size: fileStat.size, lastModified: fileStat.mtimeMs });
    } catch {
      // Bỏ qua file vừa bị di chuyển/xóa bởi tiến trình khác.
    }
  }
  return records.sort((a, b) => b.lastModified - a.lastModified);
};

const readManagedImageSnapshot = async (rootPath: string): Promise<ManagedImageSnapshot> => ({
  active: await listManagedImagesInDirectory(rootPath, rootPath),
  trash: await listManagedImagesInDirectory(rootPath, path.join(rootPath, LOCAL_IMAGE_TRASH_DIRECTORY_NAME)),
});

const getAvailableManagedImageName = async (directory: string, preferredName: string): Promise<string> => {
  const extension = path.extname(preferredName);
  const baseName = path.basename(preferredName, extension);
  for (let index = 0; index <= 10_000; index += 1) {
    const candidate = index === 0 ? preferredName : `${baseName} (${index})${extension}`;
    try {
      await access(path.join(directory, candidate));
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return candidate;
      throw error;
    }
  }
  throw new Error("Không thể tạo tên file không trùng lặp");
};

const moveManagedImages = async (
  rootPath: string,
  names: unknown,
  direction: "to-trash" | "restore",
): Promise<ImageMoveResult> => {
  if (!Array.isArray(names)) throw new Error("Danh sách ảnh không hợp lệ");
  const sourceDirectory = direction === "to-trash"
    ? rootPath
    : path.join(rootPath, LOCAL_IMAGE_TRASH_DIRECTORY_NAME);
  const targetDirectory = direction === "to-trash"
    ? path.join(rootPath, LOCAL_IMAGE_TRASH_DIRECTORY_NAME)
    : rootPath;
  await mkdir(targetDirectory, { recursive: true });
  await assertRealPathInsideDrive(rootPath, sourceDirectory);
  await assertRealPathInsideDrive(rootPath, targetDirectory);

  let moved = 0;
  let failed = 0;
  for (const rawName of names) {
    try {
      const name = sanitizeManagedImageName(rawName);
      const sourcePath = resolveDrivePath(rootPath, path.relative(rootPath, path.join(sourceDirectory, name)));
      const targetName = await getAvailableManagedImageName(targetDirectory, name);
      const targetPath = resolveDrivePath(rootPath, path.relative(rootPath, path.join(targetDirectory, targetName)));
      await rename(sourcePath, targetPath);
      moved += 1;
    } catch {
      failed += 1;
    }
  }
  return { moved, failed };
};


// ============================================================
// STORAGE IPC
// ============================================================

const registerStorageHandlers = (): void => {
  ipcMain.handle(STORAGE_READ_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    return readBootstrapCache();
  });

  ipcMain.handle(STORAGE_WRITE_CHANNEL, async (event, record: unknown) => {
    assertTrustedRenderer(event);
    await writeBootstrapCache(record);
  });

  ipcMain.handle(STORAGE_CLEAR_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    await clearBootstrapCache();
  });
};

// ============================================================
// ELECTRON MULTI-IMAGE FILE WRITING
// ============================================================

const registerImageDownloadHandlers = (): void => {
  ipcMain.handle(SERVER_IMAGE_DIRECTORY_SELECT_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    return selectServerImageDirectory(event);
  });

  ipcMain.handle(DRIVE_INFO_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    const config = await readStoredDriveConfig();
    if (!config) return { configured: false, available: false, rootPath: null, directoryName: null };
    try {
      const rootStat = await stat(config.rootPath);
      return {
        configured: true,
        available: rootStat.isDirectory(),
        rootPath: config.rootPath,
        directoryName: config.rootPath,
      };
    } catch {
      return {
        configured: true,
        available: false,
        rootPath: config.rootPath,
        directoryName: config.rootPath,
      };
    }
  });

  ipcMain.handle(DRIVE_SELECT_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    const rootPath = await selectDriveRoot(event);
    return rootPath
      ? { canceled: false, rootPath, directoryName: rootPath }
      : { canceled: true };
  });

  ipcMain.handle(DRIVE_CLEAR_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    try {
      await unlink(getDriveConfigPath());
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  });

  ipcMain.handle(DRIVE_LIST_IMAGES_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    return readManagedImageSnapshot(await getConfiguredDriveRoot());
  });

  ipcMain.handle(DRIVE_MOVE_TO_TRASH_CHANNEL, async (event, names: unknown) => {
    assertTrustedRenderer(event);
    return moveManagedImages(await getConfiguredDriveRoot(), names, "to-trash");
  });

  ipcMain.handle(DRIVE_RESTORE_CHANNEL, async (event, names: unknown) => {
    assertTrustedRenderer(event);
    return moveManagedImages(await getConfiguredDriveRoot(), names, "restore");
  });

  ipcMain.handle(DRIVE_DELETE_TRASH_CHANNEL, async (event, names: unknown) => {
    assertTrustedRenderer(event);
    if (!Array.isArray(names)) throw new Error("Danh sách ảnh không hợp lệ");
    const rootPath = await getConfiguredDriveRoot();
    const trashDirectory = path.join(rootPath, LOCAL_IMAGE_TRASH_DIRECTORY_NAME);
    try {
      await assertRealPathInsideDrive(rootPath, trashDirectory);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return { moved: 0, failed: names.length };
      throw error;
    }
    let deleted = 0;
    let failed = 0;
    for (const rawName of names) {
      try {
        const name = sanitizeManagedImageName(rawName);
        await unlink(resolveDrivePath(rootPath, path.relative(rootPath, path.join(trashDirectory, name))));
        deleted += 1;
      } catch {
        failed += 1;
      }
    }
    return { moved: deleted, failed };
  });

  ipcMain.handle(IMAGE_CREATE_SESSION_CHANNEL, async (event) => {
    assertTrustedRenderer(event);
    let rootPath: string;
    try {
      rootPath = await getConfiguredDriveRoot();
    } catch {
      const selectedRoot = await selectDriveRoot(event);
      if (!selectedRoot) return { canceled: true };
      rootPath = selectedRoot;
    }

    const sessionId = randomUUID();
    imageWriteSessions.set(sessionId, {
      directory: rootPath,
      ownerWebContentsId: event.sender.id,
    });
    event.sender.once("destroyed", () => imageWriteSessions.delete(sessionId));
    return { canceled: false, sessionId, directoryName: rootPath };
  });

  const writeSessionFile = async (
    event: IpcMainInvokeEvent,
    request: ImagePathWriteRequest,
  ): Promise<{ fileName: string }> => {
    assertTrustedRenderer(event);
    if (
      !request ||
      typeof request.sessionId !== "string" ||
      typeof request.fileName !== "string" ||
      typeof request.relativeDirectory !== "string" ||
      !(request.data instanceof Uint8Array)
    ) throw new Error("Dữ liệu file không hợp lệ");

    const session = imageWriteSessions.get(request.sessionId);
    if (!session || session.ownerWebContentsId !== event.sender.id) {
      throw new Error("Phiên ghi file không hợp lệ hoặc đã hết hạn");
    }
    if (request.data.byteLength === 0) throw new Error("File không có dữ liệu");
    if (request.data.byteLength > MAX_IMAGE_SIZE) throw new Error("File vượt quá giới hạn 25MB");

    const safeFileName = sanitizeGeneralFileName(request.fileName);
    const targetDirectory = resolveDrivePath(session.directory, request.relativeDirectory);
    await mkdir(targetDirectory, { recursive: true });
    await assertRealPathInsideDrive(session.directory, targetDirectory);
    const buffer = Buffer.from(request.data.buffer, request.data.byteOffset, request.data.byteLength);

    if (request.overwrite) {
      const targetPath = resolveDrivePath(session.directory, path.relative(session.directory, path.join(targetDirectory, safeFileName)));
      try {
        const existingStat = await lstat(targetPath);
        if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
          throw new Error("Từ chối ghi đè file không an toàn");
        }
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
      await writeFile(targetPath, buffer);
      return { fileName: safeFileName };
    }

    const extension = path.extname(safeFileName);
    const baseName = path.basename(safeFileName, extension);
    for (let index = 0; index < 10_000; index += 1) {
      const fileName = index === 0 ? safeFileName : `${baseName}-${index}${extension}`;
      const targetPath = resolveDrivePath(session.directory, path.relative(session.directory, path.join(targetDirectory, fileName)));
      try {
        await writeFile(targetPath, buffer, { flag: "wx" });
        return { fileName };
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EEXIST") continue;
        throw error;
      }
    }
    throw new Error("Không thể tạo tên file không trùng lặp");
  };

  ipcMain.handle(IMAGE_WRITE_FILE_CHANNEL, async (event, request: ImageWriteRequest) =>
    writeSessionFile(event, { ...request, relativeDirectory: "", overwrite: false }),
  );

  ipcMain.handle(IMAGE_WRITE_PATH_CHANNEL, async (event, request: ImagePathWriteRequest) =>
    writeSessionFile(event, request),
  );

  ipcMain.handle(IMAGE_CLOSE_SESSION_CHANNEL, async (event, sessionId: string) => {
    assertTrustedRenderer(event);
    if (typeof sessionId !== "string") return;
    const session = imageWriteSessions.get(sessionId);
    if (session?.ownerWebContentsId === event.sender.id) imageWriteSessions.delete(sessionId);
  });
};

// ============================================================
// NEXT.JS SERVER
// ============================================================

const getAvailablePort = async (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();

    server.once("error", reject);

    server.listen(0, APP_HOST, () => {
      const address = server.address();

      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Không thể xác định cổng chạy Next.js"));
        return;
      }

      const { port } = address;

      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });

const waitForServer = async (
  serverUrl: string,
  childProcess: ChildProcess,
): Promise<void> => {
  const startedAt = Date.now();
  let startupError: Error | null = null;

  childProcess.once("error", (error) => {
    startupError = error;
  });

  while (Date.now() - startedAt < SERVER_START_TIMEOUT_MS) {
    if (startupError) throw startupError;

    if (childProcess.exitCode !== null) {
      throw new Error(
        `Next.js server đã thoát với mã ${childProcess.exitCode}`,
      );
    }

    try {
      const response = await fetch(serverUrl, {
        signal: AbortSignal.timeout(2_000),
      });

      if (response.status < 500) return;
    } catch {
      // Server chưa sẵn sàng; tiếp tục kiểm tra trong giới hạn timeout.
    }

    await new Promise((resolve) => setTimeout(resolve, SERVER_POLL_INTERVAL_MS));
  }

  throw new Error("Hết thời gian chờ Next.js server khởi động");
};

const startProductionNextServer = async (): Promise<string> => {
  if (productionServerUrl) return productionServerUrl;

  const appRoot = app.getAppPath();
  const nextCliPath = path.join(
    appRoot,
    "node_modules",
    "next",
    "dist",
    "bin",
    "next",
  );

  await access(nextCliPath);

  const port = await getAvailablePort();
  const serverUrl = `http://${APP_HOST}:${port}`;

  nextServerProcess = spawn(
    process.execPath,
    [nextCliPath, "start", "--hostname", APP_HOST, "--port", String(port)],
    {
      cwd: appRoot,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        HOSTNAME: APP_HOST,
        NEXT_TELEMETRY_DISABLED: "1",
        PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  nextServerProcess.stdout?.on("data", (chunk: Buffer) => {
    process.stdout.write(`[Next.js] ${chunk.toString()}`);
  });

  nextServerProcess.stderr?.on("data", (chunk: Buffer) => {
    process.stderr.write(`[Next.js] ${chunk.toString()}`);
  });

  await waitForServer(serverUrl, nextServerProcess);
  productionServerUrl = serverUrl;

  return serverUrl;
};

// ============================================================
// BROWSER WINDOW
// ============================================================

const createMainWindow = async (): Promise<void> => {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }

    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://${APP_HOST}:`)) {
      event.preventDefault();

      if (url.startsWith("https://") || url.startsWith("http://")) {
        void shell.openExternal(url);
      }
    }
  });

  const appUrl = app.isPackaged
    ? await startProductionNextServer()
    : DEVELOPMENT_URL;

  await mainWindow.loadURL(appUrl);
};

// ============================================================
// PROCESS MANAGEMENT
// ============================================================

const stopProductionNextServer = (): void => {
  if (!nextServerProcess || nextServerProcess.killed) return;

  nextServerProcess.kill();
  nextServerProcess = null;
};

// ============================================================
// APP LIFECYCLE
// ============================================================

app.whenReady().then(async () => {
  registerStorageHandlers();
  registerImageDownloadHandlers();

  try {
    await createMainWindow();
  } catch (error) {
    console.error("Không thể khởi động LocalPage Desktop:", error);
    stopProductionNextServer();
    app.quit();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on("before-quit", () => {
  imageWriteSessions.clear();
  stopProductionNextServer();
  productionServerUrl = null;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
