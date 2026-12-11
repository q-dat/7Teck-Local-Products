import type {
  ImageDownloadItem,
  ImageDownloadResult,
} from "../electron/preload";

declare global {
  interface Window {
    localPageDesktop?: {
      storage: {
        readBootstrapCache: () => Promise<unknown>;
        writeBootstrapCache: (record: unknown) => Promise<void>;
        clearBootstrapCache: () => Promise<void>;
      };

      images: {
        downloadMultiple: (
          images: ImageDownloadItem[],
        ) => Promise<ImageDownloadResult>;
      };
    };
  }
}

export {};
