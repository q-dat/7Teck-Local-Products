(() => {
  "use strict";

  const API_BASE_URL_KEY = "sevenTeckApiBaseUrlV2";
  const DEFAULT_API_BASE_URL = "https://desktop-77r68ll.tailbded03.ts.net/api/local-products";
  const REQUEST_TIMEOUT_MS = 25000;

  const guardListeners = new Set();
  const guardControllers = new Set();
  let guardEventSource = null;
  let guardState = null;
  let guardLocked = true;
  let guardConnected = false;

  const publishGuard = (event) => guardListeners.forEach((listener) => listener(event));
  const isApiGuardLocked = () => guardLocked;

  function setApiGuardLocked(locked) {
    guardLocked = locked;
    if (!locked) return;
    guardControllers.forEach((controller) => {
      if (!controller.signal.aborted) {
        controller.abort(new DOMException("API Guard đã khóa request", "AbortError"));
      }
    });
  }

  function closeGuardEventSource() {
    if (guardEventSource) guardEventSource.close();
    guardEventSource = null;
    guardConnected = false;
    guardState = null;
    setApiGuardLocked(true);
  }

  async function ensureGuardEventSource() {
    if (typeof window === "undefined" || guardEventSource || guardListeners.size === 0) return;
    const baseUrl = await getApiBaseUrl();
    if (guardEventSource || guardListeners.size === 0) return;
    const eventsUrl = new URL("/api/guard-events", new URL(baseUrl).origin);
    const source = new EventSource(eventsUrl.href, { withCredentials: true });
    guardEventSource = source;

    source.onopen = () => {
      guardConnected = true;
      publishGuard({ type: "connection", connected: true });
    };
    source.onerror = () => {
      guardConnected = false;
      publishGuard({ type: "connection", connected: false });
    };
    source.addEventListener("api-guard", (event) => {
      try {
        const parsed = JSON.parse(event.data);
        if (!parsed || typeof parsed !== "object" ||
            typeof parsed.enabled !== "boolean" ||
            !Number.isSafeInteger(parsed.revision) || parsed.revision < 0) {
          publishGuard({ type: "connection", connected: false });
          return;
        }
        if (guardState && parsed.revision < guardState.revision) return;
        guardState = { enabled: parsed.enabled, revision: parsed.revision };
        setApiGuardLocked(parsed.enabled);
        publishGuard({ type: "state", state: guardState });
      } catch {
        publishGuard({ type: "connection", connected: false });
      }
    });
  }

  function subscribeApiGuardEvents(listener) {
    const hadSubscribers = guardListeners.size > 0;
    guardListeners.add(listener);
    if (hadSubscribers) {
      listener({ type: "connection", connected: guardConnected });
      if (guardConnected && guardState) listener({ type: "state", state: guardState });
    } else {
      guardState = null;
      guardConnected = false;
      setApiGuardLocked(true);
    }
    void ensureGuardEventSource().catch(() => {
      guardConnected = false;
      publishGuard({ type: "connection", connected: false });
    });
    return () => {
      guardListeners.delete(listener);
      if (guardListeners.size === 0) closeGuardEventSource();
    };
  }

  function registerGuardRequest(controller) {
    if (guardLocked) {
      controller.abort(new DOMException("API Guard đang khóa request", "AbortError"));
      return () => undefined;
    }
    guardControllers.add(controller);
    return () => guardControllers.delete(controller);
  }

  const isRecord = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);

  const normalizeApiBaseUrl = (value) => {
    const parsed = new URL(String(value || DEFAULT_API_BASE_URL).trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("API URL phải sử dụng HTTP hoặc HTTPS.");
    }
    return parsed.toString().replace(/\/+$/u, "");
  };

  async function getApiBaseUrl() {
    const stored = await chrome.storage.local.get(API_BASE_URL_KEY);
    return normalizeApiBaseUrl(stored[API_BASE_URL_KEY] || DEFAULT_API_BASE_URL);
  }

  async function setApiBaseUrl(value) {
    const baseUrl = normalizeApiBaseUrl(value);
    const origin = new URL(baseUrl).origin;
    const permissionPattern = `${origin}/*`;
    const granted = await chrome.permissions.request({ origins: [permissionPattern] });
    if (!granted) throw new Error("Chrome chưa cấp quyền kết nối tới API domain này.");
    await chrome.storage.local.set({ [API_BASE_URL_KEY]: baseUrl });
    return baseUrl;
  }

  async function apiRequest(path, options = {}) {
    if (isApiGuardLocked()) throw new DOMException("API Guard đang khóa dữ liệu.", "AbortError");
    const baseUrl = await getApiBaseUrl();
    const method = String(options.method || "GET").toUpperCase();
    const canRetry = method === "GET";
    let attempt = 0;

    while (true) {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const unregisterGuardRequest = registerGuardRequest(controller);
      const externalSignal = options.signal;
      const abortFromExternal = () => controller.abort(externalSignal?.reason);

      if (externalSignal?.aborted) abortFromExternal();
      else externalSignal?.addEventListener("abort", abortFromExternal, { once: true });

      try {
        const response = await fetch(`${baseUrl}${path}`, {
          ...options,
          method,
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            ...(options.body ? { "Content-Type": "application/json" } : {}),
            ...options.headers,
          },
        });

        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          const message = isRecord(payload) && typeof payload.message === "string"
            ? payload.message
            : `Yêu cầu thất bại (HTTP ${response.status}).`;
          if (response.status === 423 || response.status === 503) {
            throw new Error("API đang khóa quyền truy cập dữ liệu.");
          }
          if (canRetry && attempt === 0 && [502, 504].includes(response.status)) {
            attempt += 1;
            await new Promise((resolve) => window.setTimeout(resolve, 350));
            continue;
          }
          throw new Error(message);
        }
        return await response.json();
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new Error(`API quá thời gian chờ ${REQUEST_TIMEOUT_MS / 1000} giây.`);
        }
        if (canRetry && attempt === 0 && error instanceof TypeError && !externalSignal?.aborted) {
          attempt += 1;
          await new Promise((resolve) => window.setTimeout(resolve, 350));
          continue;
        }
        throw error;
      } finally {
        window.clearTimeout(timeoutId);
        externalSignal?.removeEventListener("abort", abortFromExternal);
        unregisterGuardRequest();
      }
    }
  }

  function normalizeServerImage(image, index, baseOrigin) {
    if (!isRecord(image)) return null;
    const rawUrl = typeof image.url === "string" ? image.url.trim() : "";
    if (!rawUrl) return null;

    try {
      const parsedUrl = new URL(rawUrl, baseOrigin);
      if (
        !["http:", "https:"].includes(parsedUrl.protocol) ||
        !parsedUrl.pathname.startsWith("/api/local-products/images/")
      ) {
        return null;
      }

      const dataUrl = new URL(
        `${parsedUrl.pathname}${parsedUrl.search}`,
        baseOrigin
      ).href;
      const field = ["images", "internalImages", "posters"].includes(image.field)
        ? image.field
        : "";

      if (!field) return null;

      const id = typeof image.id === "string" ? image.id.trim() : "";
      if (!id) return null;

      return {
        id,
        name: id,
        dataUrl,
        size: typeof image.size === "number" ? image.size : 0,
        type: typeof image.type === "string" ? image.type : "",
        createdAt: typeof image.createdAt === "string" ? image.createdAt : "",
        field,
      };
    } catch {
      return null;
    }
  }

  function normalizeServerImages(value, baseOrigin) {
    if (!Array.isArray(value)) return [];
    return value.reduce((images, image, index) => {
      const normalized = normalizeServerImage(image, index, baseOrigin);
      if (normalized) images.push(normalized);
      return images;
    }, []);
  }

  function parsePriceNumber(priceText, contentType) {
    const normalized = String(priceText ?? "").toLowerCase().replace(/\s/gu, "").replace(/,/gu, ".").replace("triệu", "tr").replace("ty", "tỷ");
    if (!normalized) return 0;
    if (normalized.includes("tr")) {
      const value = Number(normalized.replace("tr", ""));
      return Number.isFinite(value) ? Math.round(value * 1000000) : 0;
    }
    if (normalized.includes("tỷ")) {
      const value = Number(normalized.replace("tỷ", ""));
      return Number.isFinite(value) ? Math.round(value * 1000000000) : 0;
    }
    if (["realEstate", "rental", "propertyRental"].includes(contentType) && normalized.endsWith("đ")) {
      const value = Number(normalized.slice(0, -1));
      return Number.isFinite(value) ? Math.round(value * 1000000000) : 0;
    }
    const value = Number(normalized.replace(/[^\d.]/gu, ""));
    return Number.isFinite(value) ? value : 0;
  }

  function normalizeProduct(value, baseOrigin) {
    if (!isRecord(value) || typeof value._id !== "string" || !/^[a-f\d]{24}$/iu.test(value._id)) {
      return null;
    }
    if (typeof value.name !== "string") return null;

    const isDone = typeof value.isDone === "boolean" ? value.isDone : false;
    const priceText = typeof value.priceText === "string" ? value.priceText : "";
    const contentType = ["technology", "realEstate", "rental", "propertyRental", "toys"].includes(value.contentType) ? value.contentType : "technology";
    const cleanName = value.name.replace(/^✅\s*/u, "").trim();
    const normalizedName = isDone ? (cleanName ? `✅ ${cleanName}` : "✅") : cleanName;
    const serverImages = normalizeServerImages(value.serverImages, baseOrigin);
    const images = serverImages.filter((image) => image.field === "images");
    const internalImages = serverImages.filter((image) => image.field === "internalImages");

    return {
      ...value,
      _id: value._id.toLowerCase(),
      id: value._id.toLowerCase(),
      fullName: typeof value.fullName === "string" ? value.fullName : "",
      name: normalizedName,
      description: typeof value.description === "string" ? value.description : "",
      pin: typeof value.pin === "string" ? value.pin : "",
      status: typeof value.status === "string" ? value.status : "",
      price: typeof value.price === "number" && Number.isFinite(value.price) ? value.price : parsePriceNumber(priceText, contentType),
      priceText,
      category: typeof value.category === "string" && value.category.trim() ? value.category.trim() : "Chưa phân loại",
      categoryGroup: typeof value.categoryGroup === "string" ? value.categoryGroup : "",
      contentType,
      realEstateComment: typeof value.realEstateComment === "string" ? value.realEstateComment : "",
      serverImages,
      images,
      internalImages,
      posters: serverImages.filter((image) => image.field === "posters"),
      isDone,
      doneAt: typeof value.doneAt === "string" ? value.doneAt : "",
      createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
      mainImage: images[0] || null,
    };
  }

  function normalizeSettings(value) {
    const settings = isRecord(value) ? value : {};
    return {
      ...settings,
      commonDescription: typeof settings.commonDescription === "string" ? settings.commonDescription : "",
      globalNote: typeof settings.globalNote === "string" ? settings.globalNote : "",
      contactOptions: Array.isArray(settings.contactOptions)
        ? settings.contactOptions.filter((item) => isRecord(item) && typeof item.id === "string" && typeof item.text === "string")
        : [],
      categoryOrder: Array.isArray(settings.categoryOrder)
        ? settings.categoryOrder.filter((item) => typeof item === "string" && item.trim())
        : [],
      facebookPages: Array.isArray(settings.facebookPages) ? settings.facebookPages : [],
      facebookGroups: Array.isArray(settings.facebookGroups) ? settings.facebookGroups : [],
      facebookDuplicatePosts: Array.isArray(settings.facebookDuplicatePosts) ? settings.facebookDuplicatePosts : [],
    };
  }

  async function fetchSnapshot(options = {}) {
    if (isApiGuardLocked()) throw new DOMException("API Guard đang khóa dữ liệu.", "AbortError");
    const baseUrl = await getApiBaseUrl();
    const baseOrigin = new URL(baseUrl).origin;
    const versionPayload = await apiRequest("/sync/version", { signal: options.signal });
    if (!isRecord(versionPayload) || !Number.isSafeInteger(versionPayload.version) || versionPayload.version < 0) {
      throw new Error("Response /sync/version không đúng cấu trúc LocalPage.");
    }

    const changes = await apiRequest(`/sync/changes?since=0`, { signal: options.signal });
    if (!isRecord(changes) || !Array.isArray(changes.products) || !["snapshot", "delta"].includes(changes.mode)) {
      throw new Error("Response /sync/changes không đúng cấu trúc LocalPage.");
    }
    if (changes.mode !== "snapshot") {
      throw new Error("API không trả snapshot ban đầu khi đồng bộ từ phiên bản 0.");
    }

    const products = changes.products
      .map((item) => normalizeProduct(item, baseOrigin))
      .filter(Boolean);
    const settings = normalizeSettings(changes.state?.settings);
    const storedPreferences = await chrome.storage.local.get("localPageCompatiblePreferencesV2");
    const preferences = isRecord(storedPreferences.localPageCompatiblePreferencesV2)
      ? storedPreferences.localPageCompatiblePreferencesV2
      : {};

    return {
      sourceOrigin: baseUrl,
      syncedAt: new Date().toISOString(),
      syncVersion: changes.version,
      payload: { products, settings },
      devicePreferences: {
        includeSocialTags: typeof preferences.includeSocialTags === "boolean" ? preferences.includeSocialTags : true,
        autoCopyShareMode: preferences.autoCopyShareMode === "comment" ? "comment" : "post",
        isCopyNfkcEnabled: preferences.isCopyNfkcEnabled === true,
        selectedContactId: typeof preferences.selectedContactId === "string" ? preferences.selectedContactId : "",
        devicePlatform: preferences.devicePlatform === "ios" ? "ios" : "android",
      },
    };
  }

  window.SevenTeckApi = Object.freeze({
    fetchSnapshot,
    subscribeApiGuardEvents,
    isApiGuardLocked,
    getApiBaseUrl,
    setApiBaseUrl,
    apiRequest,
    defaultApiBaseUrl: DEFAULT_API_BASE_URL,
  });
})();
