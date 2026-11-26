const SNAPSHOT_STORAGE_KEY = "localPostingSnapshotV1";
const UI_PREFERENCES_KEY = "localPostingUiPreferencesV1";
const DIRECTORY_DATABASE = "local-posting-extension-files";
const DIRECTORY_STORE = "handles";
const DIRECTORY_HANDLE_KEY = "image-directory";
const IMAGE_TRASH_DIRECTORY = "_trash";
const IMAGE_EXTENSION_PATTERN = /\.(?:jpe?g|png|webp|heic|heif)$/iu;
const MULTIPLE_DOWNLOAD_INTERVAL_MS = 350;

const state = {
  products: [],
  settings: {},
  includeSocialTags: true,
  contactOptions: [],
  selectedContactId: "",
  contactText: "",
  sourceOrigin: "",
  syncedAt: "",
  categories: [],
  selected: [],
  queue: [],
  index: 0,
  confirmed: new Set(),
  isSyncing: false,
  isProcessing: false,
  activeTab: null,
  directoryHandle: null,
  operationMessage: "",
  currentPostText: ""
};

const $ = (id) => document.getElementById(id);
const normalize = (value) => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("vi");
const categoryOf = (product) => String(product.category ?? "").trim() || "Chưa phân loại";
const delay = (duration) => new Promise((resolve) => window.setTimeout(resolve, duration));

function updateConnectionText(message) {
  if (message) {
    $("connection").textContent = message;
    return;
  }
  if (!state.products.length) {
    $("connection").textContent = "Chưa có dữ liệu";
    return;
  }
  const time = state.syncedAt
    ? new Date(state.syncedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
    : "";
  $("connection").textContent = `${state.products.length} Technology${time ? ` · ${time}` : ""}`;
}

function updateSelectedContact(contactId, persist = true) {
  const selected = state.contactOptions.find((option) => option.id === contactId);
  state.selectedContactId = selected?.id || "";
  state.contactText = selected?.text?.trim() || "";
  $("contact-select").value = state.selectedContactId;
  $("contact-text").textContent = state.contactText || "Chưa có nội dung liên hệ.";
  if (persist) {
    void chrome.storage.local.set({
      [UI_PREFERENCES_KEY]: { selectedContactId: state.selectedContactId }
    });
  }
  if (state.queue.length) renderPostText();
}

function updateContactOptions() {
  const select = $("contact-select");
  select.replaceChildren();
  state.contactOptions.forEach((option, index) => {
    const element = document.createElement("option");
    element.value = option.id;
    const preview = option.text.trim().split(/\r?\n/u)[0].slice(0, 26);
    element.textContent = preview ? `Liên hệ ${index + 1} · ${preview}` : `Liên hệ ${index + 1}`;
    select.append(element);
  });
  select.disabled = state.contactOptions.length === 0;
  if (state.contactOptions.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Chưa có liên hệ";
    select.append(option);
  }
  const selectedExists = state.contactOptions.some((option) => option.id === state.selectedContactId);
  const nextId = selectedExists ? state.selectedContactId : (state.contactOptions[0]?.id || "");
  updateSelectedContact(nextId, false);
}

function readPostSource(product) {
  const description = String(product.description || "").trim()
    || String(state.settings.commonDescription || "").trim();
  const contact = state.contactText.trim();
  if (!contact || description.endsWith(contact)) return description;
  return description ? `${description}\n\n${contact}` : contact;
}

function extractSocialTags(value) {
  const matches = value.match(/#[\p{L}\p{N}_]+/gu) || [];
  const unique = new Map();
  for (const tag of matches) {
    const key = tag.toLocaleLowerCase("vi-VN");
    if (!unique.has(key)) unique.set(key, tag);
  }
  return [...unique.values()];
}

function removeSocialTags(value) {
  return value
    .replace(/#[\p{L}\p{N}_]+/gu, "")
    .split(/\r?\n/u)
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function randomizeSocialTags(value) {
  const tags = extractSocialTags(value);
  for (let index = tags.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [tags[index], tags[randomIndex]] = [tags[randomIndex], tags[index]];
  }
  return tags.slice(0, 5).join(" ");
}

function buildPostText(product) {
  const source = readPostSource(product);
  const cleanSource = removeSocialTags(source);
  if (!state.includeSocialTags) return cleanSource;
  const tagText = randomizeSocialTags(source);
  return [cleanSource, tagText].filter(Boolean).join("\n\n");
}

function imageExtension(image) {
  const fromType = String(image.type || "").split("/").at(-1)?.replace(/[^a-z0-9]/giu, "").toLowerCase();
  if (fromType) return fromType === "jpeg" ? "jpg" : fromType;
  const fromName = String(image.name || "").split(".").at(-1)?.replace(/[^a-z0-9]/giu, "").toLowerCase();
  return fromName || "img";
}

function imageIdSuffix(image) {
  const normalized = String(image.id || "").replace(/[^a-z0-9]/giu, "").slice(0, 8);
  return normalized || String(Math.floor(Math.random() * 900) + 100);
}

function systemImageFilename(image, index) {
  const sequence = String(Math.max(0, index + 1)).padStart(4, "0");
  return `sanpham${sequence}-${imageIdSuffix(image)}.${imageExtension(image)}`;
}

function updateFolderStatus(message) {
  $("folder-status").textContent = message || (state.directoryHandle
    ? `Ảnh máy: ${state.directoryHandle.name}`
    : "Ảnh máy: chưa liên kết");
}

async function readStoredSnapshot() {
  const result = await chrome.storage.local.get(SNAPSHOT_STORAGE_KEY);
  const snapshot = result[SNAPSHOT_STORAGE_KEY] || null;
  if (!snapshot?.payload || !Array.isArray(snapshot.payload.products)) return null;
  const technologyProducts = snapshot.payload.products.filter((product) =>
    product && typeof product === "object" && product.contentType === "technology"
  );
  if (technologyProducts.length !== snapshot.payload.products.length) {
    const sanitizedSnapshot = {
      ...snapshot,
      payload: { ...snapshot.payload, products: technologyProducts }
    };
    await chrome.storage.local.set({ [SNAPSHOT_STORAGE_KEY]: sanitizedSnapshot });
    return sanitizedSnapshot;
  }
  return snapshot;
}

async function readUiPreferences() {
  const result = await chrome.storage.local.get(UI_PREFERENCES_KEY);
  return result[UI_PREFERENCES_KEY] || {};
}

function prepareData(snapshot, uiPreferences = {}) {
  if (!snapshot?.payload || !Array.isArray(snapshot.payload.products)) {
    throw new Error("Không tìm thấy dữ liệu Local.");
  }

  const settings = snapshot.payload.settings || {};
  const preferences = snapshot.devicePreferences || {};
  state.products = snapshot.payload.products
    .filter((item) => item && typeof item === "object" && item.contentType === "technology" && item.isDone !== true)
    .map((product) => ({
      ...product,
      images: Array.isArray(product.images)
        ? product.images.filter((image) => image && typeof image.dataUrl === "string" && image.dataUrl.trim())
        : [],
      category: String(product.category || "").trim() || "Chưa phân loại"
    }));
  state.settings = settings;
  state.includeSocialTags = typeof preferences.includeSocialTags === "boolean"
    ? preferences.includeSocialTags
    : true;
  state.contactOptions = Array.isArray(settings.contactOptions)
    ? settings.contactOptions.filter((option) => option && typeof option.id === "string" && typeof option.text === "string")
    : [];
  state.selectedContactId = String(
    uiPreferences.selectedContactId || preferences.selectedContactId || ""
  );
  state.sourceOrigin = snapshot.sourceOrigin || "";
  state.syncedAt = snapshot.syncedAt || snapshot.cachedAt || "";

  const counts = new Map();
  for (const product of state.products) {
    const name = categoryOf(product);
    counts.set(name, (counts.get(name) || 0) + 1);
  }

  const ordered = [];
  for (const name of Array.isArray(settings.categoryOrder) ? settings.categoryOrder : []) {
    const actual = [...counts.keys()].find((candidate) => normalize(candidate) === normalize(name));
    if (actual && !ordered.some((item) => normalize(item.name) === normalize(actual))) {
      ordered.push({ name: actual, count: counts.get(actual) });
    }
  }
  for (const [name, count] of counts) {
    if (!ordered.some((item) => normalize(item.name) === normalize(name))) ordered.push({ name, count });
  }
  state.categories = ordered;
  state.selected = [];
  state.queue = [];
  state.index = 0;
  state.confirmed.clear();

  updateConnectionText();
  $("total-count").textContent = `${state.products.length} chưa DONE`;
  updateContactOptions();
  renderCategories();
  showView("categories-view");
}

async function loadData() {
  try {
    const [snapshot, uiPreferences] = await Promise.all([readStoredSnapshot(), readUiPreferences()]);
    if (!snapshot) {
      updateConnectionText("Chưa có dữ liệu");
      $("categories").textContent = "Mở website Local và đồng bộ một lần.";
      $("total-count").textContent = "0 sản phẩm";
      return;
    }
    prepareData(snapshot, uiPreferences);
  } catch (error) {
    updateConnectionText("Không đọc được dữ liệu");
    $("categories").textContent = error instanceof Error ? error.message : "Lỗi dữ liệu";
  }
}

function readLocalAppSnapshotFromPage() {
  const HOT_CACHE_KEY = "local-products-bootstrap-cache-v2";
  const LEGACY_HOT_CACHE_KEY = "local-products-bootstrap-cache-v1";
  const DEVICE_PREFERENCES_KEY = "local-products-device-preferences-v1";
  const DATABASE_NAME = "local-products-cloud-cache";
  const SNAPSHOT_STORE = "snapshots";
  const SNAPSHOT_RECORD_KEY = "latest-bootstrap";

  const parseJson = (value) => {
    if (!value) return null;
    try { return JSON.parse(value); } catch { return null; }
  };

  const readIndexedDbSnapshot = () => new Promise((resolve, reject) => {
    if (!window.indexedDB) return resolve(null);
    const request = window.indexedDB.open(DATABASE_NAME);
    request.onerror = () => reject(request.error || new Error("Không mở được IndexedDB Local"));
    request.onblocked = () => reject(new Error("IndexedDB Local đang bị khóa"));
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOT_STORE)) {
        database.close();
        return resolve(null);
      }
      let transaction;
      try { transaction = database.transaction(SNAPSHOT_STORE, "readonly"); }
      catch (error) { database.close(); reject(error); return; }
      const getRequest = transaction.objectStore(SNAPSHOT_STORE).get(SNAPSHOT_RECORD_KEY);
      getRequest.onsuccess = () => {
        const record = getRequest.result || null;
        database.close();
        resolve(record);
      };
      getRequest.onerror = () => {
        database.close();
        reject(getRequest.error || new Error("Không đọc được snapshot IndexedDB Local"));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error || new Error("Giao dịch đọc IndexedDB bị hủy"));
      };
    };
  });

  return (async () => {
    let hotCacheRaw = "";
    let hotCache = null;
    try {
      hotCacheRaw = window.localStorage.getItem(HOT_CACHE_KEY)
        || window.localStorage.getItem(LEGACY_HOT_CACHE_KEY)
        || "";
      hotCache = parseJson(hotCacheRaw);
    } catch { /* fallback sang IndexedDB */ }

    let record = hotCache?.payload && Array.isArray(hotCache.payload.products) ? hotCache : null;
    const source = record ? "localStorage" : "IndexedDB";
    if (!record) record = await readIndexedDbSnapshot();

    if (!record?.payload || !Array.isArray(record.payload.products)) {
      return {
        ok: false,
        error: "Không tìm thấy snapshot Local. Hãy chờ ứng dụng tải dữ liệu rồi thử lại.",
        diagnostics: {
          localStorageAvailable: Boolean(hotCacheRaw),
          indexedDbAvailable: Boolean(window.indexedDB)
        }
      };
    }

    let preferencesRaw = "";
    let preferences = {};
    try {
      preferencesRaw = window.localStorage.getItem(DEVICE_PREFERENCES_KEY) || "";
      preferences = parseJson(preferencesRaw) || {};
    } catch { /* giữ mặc định */ }

    const allProducts = record.payload.products.filter((product) => product && typeof product === "object");
    const technologyProducts = allProducts.filter((product) => product.contentType === "technology");
    return {
      ok: true,
      source,
      diagnostics: {
        totalProducts: allProducts.length,
        technologyProducts: technologyProducts.length
      },
      snapshot: {
        sourceOrigin: window.location.origin,
        cachedAt: record.cachedAt || "",
        syncVersion: Number.isFinite(record.syncVersion) ? record.syncVersion : 0,
        payload: {
          products: technologyProducts,
          settings: record.payload.settings && typeof record.payload.settings === "object" ? record.payload.settings : {}
        },
        devicePreferences: {
          includeSocialTags: preferencesRaw ? preferences.includeSocialTags === true : true,
          selectedContactId: typeof preferences.selectedContactId === "string" ? preferences.selectedContactId.trim() : ""
        }
      }
    };
  })();
}

function syncFromCurrentWebsite() {
  if (state.isSyncing) return;
  const tab = state.activeTab;
  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    updateConnectionText("Chọn tab website Local");
    return;
  }

  let parsedUrl;
  try { parsedUrl = new URL(tab.url); }
  catch {
    updateConnectionText("Tab website không hợp lệ");
    return;
  }

  const origin = parsedUrl.origin;
  const hostPattern = `${parsedUrl.protocol}//${parsedUrl.hostname}/*`;
  const permissionPromise = chrome.permissions.request({ origins: [hostPattern] });
  void performWebsiteSync(tab, origin, hostPattern, permissionPromise);
}

async function performWebsiteSync(tab, origin, hostPattern, permissionPromise) {
  state.isSyncing = true;
  $("refresh").disabled = true;
  updateConnectionText("Đang đồng bộ...");
  $("categories").textContent = "Đang đọc Local";

  try {
    const granted = await permissionPromise;
    if (!granted) throw new Error("Chưa cấp quyền cho website này.");
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readLocalAppSnapshotFromPage });
    const pageResult = results[0]?.result;
    if (!pageResult?.ok || !pageResult.snapshot) {
      throw new Error(pageResult?.error || "Không đọc được Local từ tab.");
    }

    const snapshot = {
      ...pageResult.snapshot,
      syncedAt: new Date().toISOString(),
      syncNonce: crypto.randomUUID()
    };
    await chrome.storage.local.set({ [SNAPSHOT_STORAGE_KEY]: snapshot });
    const uiPreferences = await readUiPreferences();
    prepareData(snapshot, uiPreferences);
    updateConnectionText(pageResult.diagnostics.technologyProducts === 0
      ? "Không có sản phẩm Technology"
      : `${state.products.length} chưa DONE · đồng bộ xong`);

    try {
      const scripts = await chrome.scripting.getRegisteredContentScripts();
      const scriptId = `local-posting-sync-${btoa(origin).replace(/[^a-z0-9]/gi, "").slice(0, 24)}`;
      const registration = {
        id: scriptId,
        matches: [hostPattern],
        js: ["sync.js"],
        runAt: "document_idle",
        persistAcrossSessions: true
      };
      if (scripts.some((script) => script.id === scriptId)) {
        await chrome.scripting.updateContentScripts([registration]);
      } else {
        await chrome.scripting.registerContentScripts([registration]);
      }
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["sync.js"] });
    } catch (error) {
      console.warn("Không bật được tự đồng bộ nền", error);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Đồng bộ thất bại";
    updateConnectionText(`Lỗi: ${message}`);
  } finally {
    state.isSyncing = false;
    $("refresh").disabled = false;
  }
}

async function loadActiveTabContext() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    state.activeTab = tab || null;
  } catch { state.activeTab = null; }
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs.get(tabId).then((tab) => { state.activeTab = tab; }).catch(() => { state.activeTab = null; });
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.status === "complete")) state.activeTab = tab;
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  void chrome.tabs.query({ active: true, windowId })
    .then(([tab]) => { state.activeTab = tab || null; })
    .catch(() => { state.activeTab = null; });
});

function showView(id) {
  for (const viewId of ["categories-view", "queue-view", "complete-view"]) {
    $(viewId).classList.toggle("hidden", viewId !== id);
  }
}

function renderCategories() {
  const container = $("categories");
  container.replaceChildren();
  if (!state.categories.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Không có Technology chưa DONE.";
    container.append(empty);
  }

  state.categories.forEach((category) => {
    const selectedIndex = state.selected.findIndex((name) => normalize(name) === normalize(category.name));
    const button = document.createElement("button");
    button.type = "button";
    button.className = `category${selectedIndex >= 0 ? " selected" : ""}`;
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = `${selectedIndex >= 0 ? `${selectedIndex + 1}. ` : ""}${category.name}`;
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = String(category.count);
    button.append(name, count);
    button.setAttribute("aria-pressed", String(selectedIndex >= 0));
    button.addEventListener("click", () => {
      if (selectedIndex >= 0) state.selected.splice(selectedIndex, 1);
      else state.selected.push(category.name);
      renderCategories();
    });
    container.append(button);
  });

  $("selected-count").textContent = `${state.selected.length} đã chọn`;
  $("start").disabled = state.selected.length === 0;
  renderOrder();
}

function renderOrder() {
  const list = $("order-list");
  list.replaceChildren();
  state.selected.forEach((name, index) => {
    const row = document.createElement("li");
    row.className = "order-row";
    const number = document.createElement("span");
    number.className = "number";
    number.textContent = String(index + 1);
    const label = document.createElement("span");
    label.className = "name";
    label.textContent = name;
    const up = makeMiniButton("↑", "Lên", () => moveCategory(index, -1));
    const down = makeMiniButton("↓", "Xuống", () => moveCategory(index, 1));
    const remove = makeMiniButton("×", "Bỏ", () => {
      state.selected.splice(index, 1);
      renderCategories();
    });
    up.disabled = index === 0;
    down.disabled = index === state.selected.length - 1;
    row.append(number, label, up, down, remove);
    list.append(row);
  });
}

function makeMiniButton(text, title, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mini";
  button.textContent = text;
  button.title = title;
  button.addEventListener("click", onClick);
  return button;
}

function moveCategory(index, direction) {
  const target = index + direction;
  if (target < 0 || target >= state.selected.length) return;
  [state.selected[index], state.selected[target]] = [state.selected[target], state.selected[index]];
  renderCategories();
}

function startQueue() {
  state.queue = state.selected.flatMap((category) =>
    state.products
      .filter((product) => normalize(categoryOf(product)) === normalize(category))
      .sort((first, second) => {
        const firstPrice = Number(first.price) > 0 ? Number(first.price) : Number.MAX_SAFE_INTEGER;
        const secondPrice = Number(second.price) > 0 ? Number(second.price) : Number.MAX_SAFE_INTEGER;
        return firstPrice - secondPrice || normalize(first.name).localeCompare(normalize(second.name), "vi");
      })
  );
  state.index = 0;
  state.confirmed.clear();
  if (!state.queue.length) return;
  showView("queue-view");
  renderQueue();
}

function renderPostText() {
  const product = state.queue[state.index];
  if (!product) return;
  state.currentPostText = buildPostText(product);
  $("post-text").textContent = state.currentPostText || "Sản phẩm chưa có nội dung Post.";
  $("contact-text").textContent = state.contactText || "Chưa có nội dung liên hệ.";
}

function renderQueue() {
  const product = state.queue[state.index];
  if (!product) return;
  $("queue-category").textContent = categoryOf(product).toLocaleUpperCase("vi");
  $("queue-counter").textContent = `${state.index + 1} / ${state.queue.length}`;

  const firstImage = product.images?.[0];
  if (firstImage?.dataUrl) {
    $("product-image").src = firstImage.dataUrl;
    $("product-image").alt = product.name ? `Ảnh đại diện ${product.name}` : "Ảnh đại diện sản phẩm";
    $("product-image").classList.remove("hidden");
  } else {
    $("product-image").removeAttribute("src");
    $("product-image").classList.add("hidden");
  }

  $("previous").disabled = state.index === 0 || state.isProcessing;
  $("next").disabled = state.index >= state.queue.length - 1 || state.isProcessing;
  $("confirm").disabled = state.confirmed.has(product._id) || state.isProcessing;
  $("confirm").textContent = state.confirmed.has(product._id) ? "Đã xác nhận" : "Xác nhận + tải ảnh";
  $("copy-post").disabled = state.isProcessing;
  $("queue-status").textContent = state.operationMessage || (state.confirmed.has(product._id) ? "Đã xử lý" : "");
  renderPostText();
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DIRECTORY_DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DIRECTORY_STORE)) {
        request.result.createObjectStore(DIRECTORY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Không mở được kho thư mục ảnh"));
  });
}

async function saveDirectoryHandle(handle) {
  const database = await openDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(DIRECTORY_STORE, "readwrite");
      transaction.objectStore(DIRECTORY_STORE).put(handle, DIRECTORY_HANDLE_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("Không lưu được thư mục ảnh"));
    });
  } finally {
    database.close();
  }
}

async function readDirectoryHandle() {
  const database = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(DIRECTORY_STORE, "readonly");
      const request = transaction.objectStore(DIRECTORY_STORE).get(DIRECTORY_HANDLE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Không đọc được thư mục ảnh đã lưu"));
    });
  } finally {
    database.close();
  }
}

async function loadDirectoryHandle() {
  try {
    const handle = await readDirectoryHandle();
    if (handle?.kind === "directory") {
      state.directoryHandle = handle;
      const permission = await handle.queryPermission({ mode: "readwrite" });
      updateFolderStatus(permission === "granted" ? `Ảnh máy: ${handle.name}` : `Ảnh máy: cần cấp quyền (${handle.name})`);
    }
  } catch {
    updateFolderStatus("Ảnh máy: chưa liên kết");
  }
}

async function chooseImageDirectory() {
  if (typeof window.showDirectoryPicker !== "function") {
    throw new Error("Chrome chưa hỗ trợ chọn thư mục ảnh.");
  }
  const handle = await window.showDirectoryPicker({
    id: "local-posting-image-directory",
    mode: "readwrite",
    startIn: "downloads"
  });
  state.directoryHandle = handle;
  await saveDirectoryHandle(handle);
  updateFolderStatus(`Ảnh máy: ${handle.name}`);
  return handle;
}

async function requestDirectoryAccess(handle) {
  if (typeof handle.requestPermission === "function") {
    const permission = await handle.requestPermission({ mode: "readwrite" });
    return permission === "granted";
  }
  return (await handle.queryPermission({ mode: "readwrite" })) === "granted";
}

async function getWritableImageDirectory() {
  let handle = state.directoryHandle;
  if (!handle) {
    handle = await chooseImageDirectory();
  }
  if (!(await requestDirectoryAccess(handle))) {
    updateFolderStatus("Ảnh máy: cần chọn lại thư mục");
    return null;
  }
  updateFolderStatus(`Ảnh máy: ${handle.name}`);
  return handle;
}

async function fileExists(directory, filename) {
  try {
    await directory.getFileHandle(filename);
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return false;
    throw error;
  }
}

async function availableFilename(directory, preferredName) {
  if (!(await fileExists(directory, preferredName))) return preferredName;
  const dot = preferredName.lastIndexOf(".");
  const base = dot > 0 ? preferredName.slice(0, dot) : preferredName;
  const extension = dot > 0 ? preferredName.slice(dot) : "";
  for (let index = 1; index <= 10000; index += 1) {
    const candidate = `${base} (${index})${extension}`;
    if (!(await fileExists(directory, candidate))) return candidate;
  }
  throw new Error("Không tạo được tên file trong _trash");
}

async function moveImageToTrash(sourceDirectory, trashDirectory, filename) {
  const sourceHandle = await sourceDirectory.getFileHandle(filename);
  const sourceFile = await sourceHandle.getFile();
  const targetName = await availableFilename(trashDirectory, filename);
  const targetHandle = await trashDirectory.getFileHandle(targetName, { create: true });
  const writable = await targetHandle.createWritable();
  try {
    await writable.write(sourceFile);
    await writable.close();
  } catch (error) {
    try { await writable.close(); } catch { /* giữ lỗi ghi file đầu tiên */ }
    await trashDirectory.removeEntry(targetName).catch(() => undefined);
    throw error;
  }

  const copied = await targetHandle.getFile();
  if (copied.size !== sourceFile.size) {
    await trashDirectory.removeEntry(targetName).catch(() => undefined);
    throw new Error(`Xác minh bản sao thất bại: ${filename}`);
  }
  await sourceDirectory.removeEntry(filename);
}

async function archiveLocalImagesToTrash() {
  let rootHandle;
  try {
    rootHandle = await getWritableImageDirectory();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { moved: 0, failed: 0, skipped: true };
    }
    return { moved: 0, failed: 1, skipped: false, error: error instanceof Error ? error.message : "Không truy cập được thư mục ảnh" };
  }
  if (!rootHandle) return { moved: 0, failed: 0, skipped: true };

  try {
    const imageNames = [];
    for await (const entry of rootHandle.values()) {
      if (entry.kind === "file" && IMAGE_EXTENSION_PATTERN.test(entry.name.trim())) {
        imageNames.push(entry.name);
      }
    }
    if (imageNames.length === 0) return { moved: 0, failed: 0, skipped: false };
    const trashHandle = await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: true });
    let moved = 0;
    let failed = 0;
    for (const name of imageNames) {
      try {
        await moveImageToTrash(rootHandle, trashHandle, name);
        moved += 1;
      } catch {
        failed += 1;
      }
    }
    return { moved, failed, skipped: false };
  } catch (error) {
    return { moved: 0, failed: 1, skipped: false, error: error instanceof Error ? error.message : "Không thể chuyển ảnh vào _trash" };
  }
}

async function linkImageDirectory() {
  try {
    await chooseImageDirectory();
    $("queue-status").textContent = "Đã liên kết thư mục ảnh máy";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    updateFolderStatus("Không liên kết được thư mục ảnh");
    $("queue-status").textContent = error instanceof Error ? error.message : "Không thể liên kết thư mục";
  }
}

function requestDownload(url, filename) {
  return new Promise((resolve) => {
    chrome.downloads.download({
      url,
      filename,
      conflictAction: "uniquify",
      saveAs: false
    }, (downloadId) => {
      if (chrome.runtime.lastError || downloadId === undefined) resolve(false);
      else resolve(true);
    });
  });
}

async function downloadImages(images) {
  let downloaded = 0;
  const failedNames = [];
  let attempted = false;
  for (let index = images.length - 1; index >= 0; index -= 1) {
    const image = images[index];
    if (!image) continue;
    if (attempted) await delay(MULTIPLE_DOWNLOAD_INTERVAL_MS);
    attempted = true;
    const url = String(image.dataUrl || "");
    const filename = systemImageFilename(image, index);
    if (!/^https?:\/\//iu.test(url)) {
      failedNames.push(filename);
      continue;
    }
    let success = false;
    try { success = await requestDownload(url, filename); } catch { success = false; }
    if (success) downloaded += 1;
    else failedNames.push(filename);
  }
  return { downloaded, failedNames };
}

async function copyPost(product) {
  const text = (state.currentPostText || buildPostText(product)).trim();
  if (!text) return false;
  await navigator.clipboard.writeText(text);
  return true;
}

async function confirmCurrent() {
  const product = state.queue[state.index];
  if (!product || state.confirmed.has(product._id) || state.isProcessing) return;
  state.isProcessing = true;
  $("confirm").disabled = true;
  $("confirm").textContent = "Đang xử lý...";
  $("previous").disabled = true;
  $("next").disabled = true;
  $("copy-post").disabled = true;
  $("queue-status").textContent = "Đang xử lý sản phẩm";
  state.operationMessage = "";

  const feedback = [];
  try {
    let archiveResult = { moved: 0, failed: 0, skipped: false };
    if (Array.isArray(product.images) && product.images.length > 0) {
      archiveResult = await archiveLocalImagesToTrash();
      if (archiveResult.moved > 0) feedback.push(`${archiveResult.moved} ảnh cũ → _trash`);
      if (archiveResult.failed > 0) feedback.push(`${archiveResult.failed} ảnh chưa chuyển được`);
      if (archiveResult.skipped) feedback.push("Bỏ qua _trash");
    }

    try {
      feedback.push(await copyPost(product) ? "Đã copy Post" : "Post trống");
    } catch {
      feedback.push("Copy Post lỗi");
    }

    const images = Array.isArray(product.images) ? product.images : [];
    if (images.length === 0) {
      feedback.push("Không có ảnh");
    } else {
      const downloadResult = await downloadImages(images);
      feedback.push(`Tải ${downloadResult.downloaded}/${images.length} ảnh`);
      if (downloadResult.failedNames.length) {
        feedback.push(`Lỗi: ${downloadResult.failedNames.slice(0, 2).join(", ")}`);
      }
    }

    state.confirmed.add(product._id);
    state.operationMessage = feedback.join(" · ");
    if (state.index >= state.queue.length - 1) {
      $("complete-count").textContent = `${state.confirmed.size}/${state.queue.length} sản phẩm`;
      showView("complete-view");
    } else {
      state.index += 1;
      renderQueue();
    }
  } catch (error) {
    state.operationMessage = error instanceof Error ? error.message : "Không thể xử lý sản phẩm";
    $("queue-status").textContent = state.operationMessage;
  } finally {
    state.isProcessing = false;
    if (!$("queue-view").classList.contains("hidden")) renderQueue();
  }
}

async function handleCopyPost() {
  const product = state.queue[state.index];
  if (!product) return;
  try {
    const copied = await copyPost(product);
    $("copy-post").textContent = copied ? "Đã copy" : "Post trống";
    window.setTimeout(() => { $("copy-post").textContent = "Copy Post"; }, 1100);
  } catch {
    $("copy-post").textContent = "Copy lỗi";
    window.setTimeout(() => { $("copy-post").textContent = "Copy Post"; }, 1100);
  }
}

$("refresh").addEventListener("click", syncFromCurrentWebsite);
$("link-image-folder").addEventListener("click", linkImageDirectory);
$("contact-select").addEventListener("change", (event) => updateSelectedContact(event.currentTarget.value));
$("start").addEventListener("click", startQueue);
$("previous").addEventListener("click", () => {
  if (state.isProcessing) return;
  state.index = Math.max(0, state.index - 1);
  state.operationMessage = "";
  renderQueue();
});
$("next").addEventListener("click", () => {
  if (state.isProcessing) return;
  state.index = Math.min(state.queue.length - 1, state.index + 1);
  state.operationMessage = "";
  renderQueue();
});
$("confirm").addEventListener("click", confirmCurrent);
$("copy-post").addEventListener("click", handleCopyPost);
$("back-categories").addEventListener("click", () => showView("categories-view"));
$("review").addEventListener("click", () => {
  state.index = Math.max(0, state.queue.length - 1);
  state.operationMessage = "";
  showView("queue-view");
  renderQueue();
});
$("finish").addEventListener("click", () => {
  state.selected = [];
  state.queue = [];
  state.confirmed.clear();
  state.operationMessage = "";
  renderCategories();
  showView("categories-view");
});

void (async () => {
  await Promise.all([loadActiveTabContext(), loadDirectoryHandle()]);
  await loadData();
})();
