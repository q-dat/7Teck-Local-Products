import { contextBridge, ipcRenderer } from "electron";

const STORAGE_READ_CHANNEL = "local-page:storage:read-bootstrap-cache";
const STORAGE_WRITE_CHANNEL = "local-page:storage:write-bootstrap-cache";
const STORAGE_CLEAR_CHANNEL = "local-page:storage:clear-bootstrap-cache";
const IMAGE_WRITE_FILE_CHANNEL = "local-page:images:write-file";
const IMAGE_CREATE_SESSION_CHANNEL = "local-page:images:create-session";
const IMAGE_WRITE_PATH_CHANNEL = "local-page:images:write-path";
const IMAGE_CLOSE_SESSION_CHANNEL = "local-page:images:close-session";
const DRIVE_INFO_CHANNEL = "local-page:drive:info";
const DRIVE_SELECT_CHANNEL = "local-page:drive:select";
const SERVER_IMAGE_DIRECTORY_SELECT_CHANNEL = "local-page:server-images:select-directory";
const DRIVE_CLEAR_CHANNEL = "local-page:drive:clear";
const DRIVE_LIST_IMAGES_CHANNEL = "local-page:drive:list-images";
const DRIVE_MOVE_TO_TRASH_CHANNEL = "local-page:drive:move-to-trash";
const DRIVE_RESTORE_CHANNEL = "local-page:drive:restore";
const DRIVE_DELETE_TRASH_CHANNEL = "local-page:drive:delete-trash";

export interface DesktopDriveInfo {
  configured: boolean;
  available: boolean;
  rootPath: string | null;
  directoryName: string | null;
}

export interface DesktopDriveSelectionResult {
  canceled: boolean;
  rootPath?: string;
  directoryName?: string;
}

export interface DesktopImageWriteResult {
  canceled: boolean;
  sessionId?: string;
  directoryName?: string;
}

export interface DesktopManagedImage {
  name: string;
  size: number;
  lastModified: number;
}

export interface DesktopManagedImageSnapshot {
  active: DesktopManagedImage[];
  trash: DesktopManagedImage[];
}

export interface DesktopImageMoveResult {
  moved: number;
  failed: number;
}

export interface DesktopImageDownloadBridge {
  createWriteSession: () => Promise<DesktopImageWriteResult>;
  writeFile: (
    sessionId: string,
    fileName: string,
    data: Uint8Array,
  ) => Promise<{ fileName: string }>;
  writeFileToPath: (
    sessionId: string,
    relativeDirectory: string,
    fileName: string,
    data: Uint8Array,
    overwrite?: boolean,
  ) => Promise<{ fileName: string }>;
  closeSession: (sessionId: string) => Promise<void>;
}

export interface DesktopServerImageStorageBridge {
  selectDirectory: () => Promise<string | null>;
}

export interface DesktopImageStorageBridge {
  getDriveInfo: () => Promise<DesktopDriveInfo>;
  selectDrive: () => Promise<DesktopDriveSelectionResult>;
  clearDrive: () => Promise<void>;
  listImages: () => Promise<DesktopManagedImageSnapshot>;
  moveToTrash: (names: string[]) => Promise<DesktopImageMoveResult>;
  restoreFromTrash: (names: string[]) => Promise<DesktopImageMoveResult>;
  deleteTrashImages: (names: string[]) => Promise<DesktopImageMoveResult>;
}

const localPageDesktopApi = {
  storage: {
    readBootstrapCache: (): Promise<unknown> =>
      ipcRenderer.invoke(STORAGE_READ_CHANNEL),
    writeBootstrapCache: (record: unknown): Promise<void> =>
      ipcRenderer.invoke(STORAGE_WRITE_CHANNEL, record),
    clearBootstrapCache: (): Promise<void> =>
      ipcRenderer.invoke(STORAGE_CLEAR_CHANNEL),
  },
  images: {
    createWriteSession: (): Promise<DesktopImageWriteResult> =>
      ipcRenderer.invoke(IMAGE_CREATE_SESSION_CHANNEL),
    writeFile: (
      sessionId: string,
      fileName: string,
      data: Uint8Array,
    ): Promise<{ fileName: string }> =>
      ipcRenderer.invoke(IMAGE_WRITE_FILE_CHANNEL, {
        sessionId,
        fileName,
        data,
      }),
    writeFileToPath: (
      sessionId: string,
      relativeDirectory: string,
      fileName: string,
      data: Uint8Array,
      overwrite = false,
    ): Promise<{ fileName: string }> =>
      ipcRenderer.invoke(IMAGE_WRITE_PATH_CHANNEL, {
        sessionId,
        relativeDirectory,
        fileName,
        data,
        overwrite,
      }),
    closeSession: (sessionId: string): Promise<void> =>
      ipcRenderer.invoke(IMAGE_CLOSE_SESSION_CHANNEL, sessionId),
  } satisfies DesktopImageDownloadBridge,
  serverImages: {
    selectDirectory: (): Promise<string | null> =>
      ipcRenderer.invoke(SERVER_IMAGE_DIRECTORY_SELECT_CHANNEL),
  } satisfies DesktopServerImageStorageBridge,
  drive: {
    getDriveInfo: (): Promise<DesktopDriveInfo> =>
      ipcRenderer.invoke(DRIVE_INFO_CHANNEL),
    selectDrive: (): Promise<DesktopDriveSelectionResult> =>
      ipcRenderer.invoke(DRIVE_SELECT_CHANNEL),
    clearDrive: (): Promise<void> => ipcRenderer.invoke(DRIVE_CLEAR_CHANNEL),
    listImages: (): Promise<DesktopManagedImageSnapshot> =>
      ipcRenderer.invoke(DRIVE_LIST_IMAGES_CHANNEL),
    moveToTrash: (names: string[]): Promise<DesktopImageMoveResult> =>
      ipcRenderer.invoke(DRIVE_MOVE_TO_TRASH_CHANNEL, names),
    restoreFromTrash: (names: string[]): Promise<DesktopImageMoveResult> =>
      ipcRenderer.invoke(DRIVE_RESTORE_CHANNEL, names),
    deleteTrashImages: (names: string[]): Promise<DesktopImageMoveResult> =>
      ipcRenderer.invoke(DRIVE_DELETE_TRASH_CHANNEL, names),
  } satisfies DesktopImageStorageBridge,
};

contextBridge.exposeInMainWorld("localPageDesktop", localPageDesktopApi);
