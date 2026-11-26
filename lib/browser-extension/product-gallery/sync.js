(() => {
  const SYNC_INITIALIZED_FLAG = "__localProductGallerySyncInitializedV3";
  const FILTER_REVISION = 3;
  const SYNC_INTERVAL_MS = 30000;

  if (window[SYNC_INITIALIZED_FLAG]) return;
  window[SYNC_INITIALIZED_FLAG] = true;

  let lastSignature = "";
  let syncInProgress = false;
  let cachedHotCacheRaw = null;
  let cachedHotCacheRecord = null;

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

    const request = window.indexedDB.open("local-products-cloud-cache");
    request.onerror = () => reject(request.error || new Error("Không mở được IndexedDB Local"));
    request.onblocked = () => reject(new Error("IndexedDB Local đang bị khóa"));
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("snapshots")) {
        database.close();
        resolve(null);
        return;
      }

      let transaction;
      try {
        transaction = database.transaction("snapshots", "readonly");
      } catch (error) {
        database.close();
        reject(error);
        return;
      }

      const getRequest = transaction.objectStore("snapshots").get("latest-bootstrap");
      getRequest.onsuccess = () => {
        const record = getRequest.result || null;
        database.close();
        resolve(record);
      };
      getRequest.onerror = () => {
        database.close();
        reject(getRequest.error || new Error("Không đọc được snapshot IndexedDB"));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error || new Error("Đọc snapshot IndexedDB bị hủy"));
      };
    };
  });

  const readSnapshotRecord = async () => {
    let hotCacheRaw = "";
    try {
      hotCacheRaw = window.localStorage.getItem("local-products-bootstrap-cache-v2")
        || window.localStorage.getItem("local-products-bootstrap-cache-v1")
        || "";
    } catch {
      hotCacheRaw = "";
    }

    let hotCache = null;
    if (hotCacheRaw && hotCacheRaw === cachedHotCacheRaw) {
      hotCache = cachedHotCacheRecord;
    } else {
      hotCache = parseJson(hotCacheRaw);
      cachedHotCacheRaw = hotCacheRaw;
      cachedHotCacheRecord = hotCache;
    }

    if (hotCache?.payload && Array.isArray(hotCache.payload.products)) {
      return { record: hotCache, raw: hotCacheRaw };
    }

    const indexedDbRecord = await readIndexedDbSnapshot();
    if (indexedDbRecord?.payload && Array.isArray(indexedDbRecord.payload.products)) {
      return { record: indexedDbRecord, raw: "" };
    }

    return { record: null, raw: hotCacheRaw };
  };

  const buildSnapshot = (record, preferences) => {
    const products = record.payload.products
      .filter((product) => {
        if (!product || typeof product !== "object" || product.contentType !== "technology" || product.isDone === true) {
          return false;
        }

        const firstImage = Array.isArray(product.images) ? product.images[0] : null;
        return Boolean(
          firstImage &&
          typeof firstImage.dataUrl === "string" &&
          firstImage.dataUrl.trim().length > 0
        );
      })
      .map((product, index) => {
        const firstImage = product.images[0];

        return {
          id: typeof product._id === "string" && product._id.trim()
            ? product._id
            : `local-product-${index}`,
          name: product.name,
          description: typeof product.description === "string" ? product.description : "",
          price: typeof product.price === "number" && Number.isFinite(product.price) ? product.price : 0,
          priceText: typeof product.priceText === "string" ? product.priceText : "",
          category: typeof product.category === "string" ? product.category : "",
          isDone: false,
          contentType: "technology",
          realEstateComment: typeof product.realEstateComment === "string" ? product.realEstateComment : "",
          mainImage: {
            id: typeof firstImage.id === "string" ? firstImage.id : "",
            name: typeof firstImage.name === "string" ? firstImage.name : "",
            dataUrl: firstImage.dataUrl.trim(),
            type: typeof firstImage.type === "string" ? firstImage.type : ""
          }
        };
      });

    const sourceSettings = record.payload.settings && typeof record.payload.settings === "object"
      ? record.payload.settings
      : {};
    const contactOptions = Array.isArray(sourceSettings.contactOptions)
      ? sourceSettings.contactOptions
          .filter((item) => item && typeof item.id === "string" && typeof item.text === "string")
          .map((item) => ({ id: item.id, text: item.text }))
      : [];

    return {
      filterRevision: FILTER_REVISION,
      sourceOrigin: window.location.origin,
      payload: {
        products,
        settings: {
          commonDescription: typeof sourceSettings.commonDescription === "string"
            ? sourceSettings.commonDescription
            : "",
          contactOptions,
          categoryOrder: Array.isArray(sourceSettings.categoryOrder)
            ? sourceSettings.categoryOrder.filter((category) => typeof category === "string" && category.trim())
            : []
        }
      },
      devicePreferences: {
        selectedContactId: typeof preferences.selectedContactId === "string"
          ? preferences.selectedContactId.trim()
          : ""
      }
    };
  };

  const syncLocalSnapshot = async () => {
    if (syncInProgress || window.location.protocol === "chrome-extension:") {
      return { ok: false, error: "Một lượt đồng bộ khác đang chạy." };
    }

    syncInProgress = true;
    try {
      const [snapshotResult, preferencesRaw] = await Promise.all([
        readSnapshotRecord(),
        Promise.resolve((() => {
          try {
            return window.localStorage.getItem("local-products-device-preferences-v1") || "";
          } catch {
            return "";
          }
        })())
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
        preferencesRaw,
        JSON.stringify(record.payload.settings || {})
      ].join("::");

      if (signature === lastSignature) {
        return { ok: true, changed: false, productCount: record.payload.products.length };
      }

      const snapshot = buildSnapshot(record, preferences);
      const response = await chrome.runtime.sendMessage({
        type: "PRODUCT_GALLERY_SYNC",
        snapshot
      });

      if (!response?.ok) {
        throw new Error(response?.error || "Extension không lưu được snapshot Local.");
      }

      lastSignature = signature;
      return { ok: true, changed: true, productCount: snapshot.payload.products.length };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể đồng bộ Local.";
      console.debug("Local Product Gallery: đồng bộ thất bại", error);
      return { ok: false, error: message };
    } finally {
      syncInProgress = false;
    }
  };

  const forceSyncAfterCurrentRun = async () => {
    const deadline = Date.now() + 8000;
    while (syncInProgress && Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    if (syncInProgress) {
      return { ok: false, error: "Đồng bộ trước đó chưa hoàn tất. Vui lòng thử lại." };
    }
    lastSignature = "";
    return syncLocalSnapshot();
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "PRODUCT_GALLERY_FORCE_SYNC_V3") return false;
    void forceSyncAfterCurrentRun().then(sendResponse);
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
