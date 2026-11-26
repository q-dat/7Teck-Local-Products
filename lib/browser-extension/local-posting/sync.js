(() => {
  const SNAPSHOT_STORAGE_KEY = "localPostingSnapshotV1";
  const HOT_CACHE_KEY = "local-products-bootstrap-cache-v2";
  const LEGACY_HOT_CACHE_KEY = "local-products-bootstrap-cache-v1";
  const DEVICE_PREFERENCES_KEY = "local-products-device-preferences-v1";
  const DATABASE_NAME = "local-products-cloud-cache";
  const DATABASE_VERSION = 2;
  const SNAPSHOT_STORE = "snapshots";
  const SNAPSHOT_RECORD_KEY = "latest-bootstrap";
  const SYNC_INTERVAL_MS = 30000;
  const SYNC_INITIALIZED_FLAG = "__localPostingQueueSyncInitialized";

  if (window[SYNC_INITIALIZED_FLAG]) return;
  window[SYNC_INITIALIZED_FLAG] = true;

  let lastSignature = "";
  let syncInProgress = false;
  let lastHotCacheRaw = null;
  let lastHotCacheRecord = null;

  const parseJson = (value) => {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };

  const readIndexedDbSnapshot = () => new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      resolve(null);
      return;
    }

    const request = window.indexedDB.open(DATABASE_NAME);
    request.onerror = () => reject(request.error || new Error("Không mở được IndexedDB"));
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOT_STORE)) {
        database.close();
        resolve(null);
        return;
      }

      const transaction = database.transaction(SNAPSHOT_STORE, "readonly");
      const getRequest = transaction.objectStore(SNAPSHOT_STORE).get(SNAPSHOT_RECORD_KEY);
      getRequest.onsuccess = () => {
        const record = getRequest.result || null;
        database.close();
        resolve(record);
      };
      getRequest.onerror = () => {
        database.close();
        reject(getRequest.error || new Error("Không đọc được snapshot IndexedDB"));
      };
    };
  });

  const readSnapshotRecord = async () => {
    const hotCacheRaw =
      window.localStorage.getItem(HOT_CACHE_KEY) ||
      window.localStorage.getItem(LEGACY_HOT_CACHE_KEY);
    let hotCache = null;
    if (hotCacheRaw && hotCacheRaw === lastHotCacheRaw) {
      hotCache = lastHotCacheRecord;
    } else {
      hotCache = parseJson(hotCacheRaw);
      lastHotCacheRaw = hotCacheRaw;
      lastHotCacheRecord = hotCache;
    }

    if (hotCache?.payload && Array.isArray(hotCache.payload.products)) {
      return { record: hotCache, raw: hotCacheRaw || "" };
    }

    const indexedDbRecord = await readIndexedDbSnapshot();
    if (indexedDbRecord?.payload && Array.isArray(indexedDbRecord.payload.products)) {
      return { record: indexedDbRecord, raw: "" };
    }

    return { record: null, raw: hotCacheRaw || "" };
  };

  const syncLocalSnapshot = async () => {
    if (syncInProgress || window.location.protocol === "chrome-extension:") {
      return { ok: false, error: "Một lượt đồng bộ khác đang chạy." };
    }
    syncInProgress = true;

    try {
      const [snapshotResult, preferencesRaw] = await Promise.all([
        readSnapshotRecord(),
        Promise.resolve(window.localStorage.getItem(DEVICE_PREFERENCES_KEY) || "")
      ]);

      const record = snapshotResult.record;
      if (!record?.payload || !Array.isArray(record.payload.products)) {
        return { ok: false, error: "Không tìm thấy snapshot Local trong localStorage hoặc IndexedDB." };
      }

      const preferences = parseJson(preferencesRaw) || {};
      const signature = [
        record.cachedAt || "",
        String(record.syncVersion ?? ""),
        snapshotResult.raw,
        preferencesRaw
      ].join("::");

      if (signature === lastSignature) {
        return { ok: true, changed: false, productCount: record.payload.products.length };
      }

      const technologyProducts = record.payload.products.filter((product) =>
        product && typeof product === "object" && product.contentType === "technology"
      );
      const snapshot = {
        sourceOrigin: window.location.origin,
        cachedAt: record.cachedAt || "",
        syncVersion: Number.isFinite(record.syncVersion) ? record.syncVersion : 0,
        payload: {
          products: technologyProducts,
          settings: record.payload.settings || {}
        },
        devicePreferences: {
          includeSocialTags: preferencesRaw ? preferences.includeSocialTags === true : true,
          selectedContactId: typeof preferences.selectedContactId === "string"
            ? preferences.selectedContactId.trim()
            : ""
        }
      };

      const response = await chrome.runtime.sendMessage({
        type: "LOCAL_POSTING_SYNC",
        snapshot
      });
      if (!response?.ok) {
        throw new Error(response?.error || "Extension không lưu được snapshot Local.");
      }

      lastSignature = signature;
      return { ok: true, changed: true, productCount: technologyProducts.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể đồng bộ Local.";
      console.debug("Local Posting Queue: đồng bộ thất bại", error);
      return { ok: false, error: message };
    } finally {
      syncInProgress = false;
    }
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "LOCAL_POSTING_FORCE_SYNC") return false;
    lastSignature = "";
    void syncLocalSnapshot().then(sendResponse);
    return true;
  });

  void syncLocalSnapshot();
  window.addEventListener("focus", () => void syncLocalSnapshot());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncLocalSnapshot();
  });
  window.setInterval(() => {
    if (document.visibilityState === "visible") void syncLocalSnapshot();
  }, SYNC_INTERVAL_MS);
})();
