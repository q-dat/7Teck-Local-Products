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
  isCopyNfkcEnabled: false,
  autoCopyShareMode: "post",
  devicePlatform: "android",
  contactOptions: [],
  selectedContactId: "",
  contactText: "",
  sourceOrigin: "",
  syncedAt: "",
  categories: [],
  activeContentType: "technology",
  selected: [],
  queue: [],
  index: 0,
  confirmed: new Set(),
  isSyncing: false,
  isProcessing: false,
  activeTab: null,
  directoryHandle: null,
  activeImageNames: new Set(),
  trashImageNames: new Set(),
  imageObjectUrls: new Set(),
  operationMessage: "",
  currentPostText: "",
  lastProcessed: null,
  previewProducts: { left: null, right: null },
  manualImageSelection: false,
  activeImageFiles: [],
  trashImageFiles: [],
  postQueueCopyTime: new Date().toTimeString().slice(0, 5),
  postQueueCopyInterval: "00"
};

const $ = (id) => document.getElementById(id);

function showToast(message, type = "info") {
  const container = $("toast-container");
  if (!container || !message) return;
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  container.append(toast);
  window.setTimeout(() => {
    toast.classList.add("toast-leaving");
    window.setTimeout(() => toast.remove(), 180);
  }, 820);
}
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
  $("connection").textContent = `${state.products.length} sản phẩm chưa DONE${time ? ` · ${time}` : ""}`;
}

function updateSelectedContact(contactId, persist = true) {
  const selected = state.contactOptions.find((option) => option.id === contactId);
  state.selectedContactId = selected?.id || "";
  state.contactText = selected?.text?.trim() || "";
  $("contact-select").value = state.selectedContactId;
  $("contact-text").textContent = state.contactText || "Chưa có nội dung liên hệ.";
  if (persist) {
    void chrome.storage.local.set({
      [UI_PREFERENCES_KEY]: {
        selectedContactId: state.selectedContactId,
        postQueueCopyTime: state.postQueueCopyTime,
        postQueueCopyInterval: state.postQueueCopyInterval
      },
      localPageCompatiblePreferencesV2: {
        includeSocialTags: state.includeSocialTags,
        isCopyNfkcEnabled: state.isCopyNfkcEnabled,
        autoCopyShareMode: state.autoCopyShareMode,
        selectedContactId: state.selectedContactId,
        devicePlatform: state.devicePlatform
      }
    });
  }
  if (state.queue.length) renderQueue();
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

function normalizeCommentPrice(priceText) {
  const cleanPrice = String(priceText ?? "").trim().replace(/^📌?\s*giá\s*:\s*/iu, "").trim();
  if (!cleanPrice || /liên\s*hệ/iu.test(cleanPrice)) return cleanPrice;
  const normalized = cleanPrice.replace(/\s*(triệu|trieu)\s*$/iu, "tr").replace(/\s*tr\s*$/iu, "tr").replace(/,/g, ".").replace(/\s+/g, "");
  return /tr$/iu.test(normalized) ? normalized : `${normalized}tr`;
}

function formatCommentPriceTypography(priceText) {
  const digits = { "0": "𝟎", "1": "𝟏", "2": "𝟐", "3": "𝟑", "4": "𝟒", "5": "𝟓", "6": "𝟔", "7": "𝟕", "8": "𝟖", "9": "𝟗" };
  return String(priceText ?? "").replace(/[0-9]/gu, (digit) => digits[digit] || digit).replace(/tr/giu, "𝐭𝐫");
}

function buildCommentText(product) {
  const title = String(product.name ?? "").trim();
  const description = String(product.description ?? "").trim() || String(state.settings.commonDescription ?? "").trim();
  const contact = state.contactText.trim();
  if (["realEstate", "rental", "propertyRental"].includes(product.contentType)) {
    const price = formatCommentPriceTypography(String(product.priceText ?? "").trim().replace(/^(?:💰|📌)?\s*giá(?:\s*bán)?\s*:\s*/iu, "").trim());
    const heading = [title, price ? `GIÁ ${price}` : ""].filter(Boolean).join(" - ");
    const sections = [heading, String(product.realEstateComment ?? "")].filter(Boolean);
    const content = sections.join("\n\n");
    return contact && !content.endsWith(contact) ? `${content}\n\n${contact}` : content || contact;
  }
  const price = formatCommentPriceTypography(normalizeCommentPrice(product.priceText));
  const bullets = description.split(/\r?\n/u).map((line) => line.trim()).filter((line) => /^[+•]/u.test(line));
  const heading = [title, price ? `📌Giá: ${price}` : ""].filter(Boolean).join("\n");
  const body = [heading, bullets.join("\n")].filter(Boolean).join("\n\n");
  return contact && !body.endsWith(contact) ? `${body}\n\n${contact}` : body || contact;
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

async function readUiPreferences() {
  const result = await chrome.storage.local.get(UI_PREFERENCES_KEY);
  return result[UI_PREFERENCES_KEY] || {};
}

function rebuildCategories() {
  const scopedProducts = state.products.filter(
    (product) => product.contentType === state.activeContentType
  );
  const counts = new Map();
  for (const product of scopedProducts) {
    const name = categoryOf(product);
    counts.set(name, (counts.get(name) || 0) + 1);
  }

  const ordered = [];
  const categoryOrder = Array.isArray(state.settings.categoryOrder)
    ? state.settings.categoryOrder
    : [];
  for (const name of categoryOrder) {
    const actual = [...counts.keys()].find((candidate) => normalize(candidate) === normalize(name));
    if (actual && !ordered.some((item) => normalize(item.name) === normalize(actual))) {
      ordered.push({ name: actual, count: counts.get(actual) });
    }
  }
  for (const [name, count] of counts) {
    if (!ordered.some((item) => normalize(item.name) === normalize(name))) {
      ordered.push({ name, count });
    }
  }

  state.categories = ordered;
  state.selected = state.selected.filter((selectedName) =>
    ordered.some((category) => normalize(category.name) === normalize(selectedName))
  );
  state.queue = [];
  state.index = 0;
  state.confirmed.clear();
  renderCategories();
  showView("categories-view");
}

function isValidClockTime(value) {
  const match = /^(\d{2}):(\d{2})$/u.exec(String(value ?? ""));
  if (!match) return false;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function renderScheduleControls() {
  $("schedule-time").value = state.postQueueCopyTime;
  $("schedule-interval").value = state.postQueueCopyInterval;
  $("schedule-next-label").textContent = `Mốc tiếp theo: ${state.postQueueCopyTime}`;
  $("copy-schedule-time").textContent = `Copy ${state.postQueueCopyTime.replace(":", "")}`;
}

async function persistSchedulePreferences() {
  const previous = await readUiPreferences();
  await chrome.storage.local.set({
    [UI_PREFERENCES_KEY]: {
      ...previous,
      postQueueCopyTime: state.postQueueCopyTime,
      postQueueCopyInterval: state.postQueueCopyInterval
    }
  });
}

function setScheduleTime(value) {
  if (!isValidClockTime(value)) return;
  state.postQueueCopyTime = value;
  renderScheduleControls();
  void persistSchedulePreferences();
}

function setScheduleInterval(value) {
  state.postQueueCopyInterval = String(value ?? "").replace(/\D/gu, "").slice(0, 2);
  $("schedule-interval").value = state.postQueueCopyInterval;
  void persistSchedulePreferences();
}

async function copyAndAdvanceScheduleTime() {
  const timeValue = $("schedule-time").value;
  const intervalValue = state.postQueueCopyInterval;
  const timeMatch = /^(\d{2}):(\d{2})$/u.exec(timeValue);
  const intervalMinutes = Number(intervalValue);

  if (!timeMatch || !isValidClockTime(timeValue)) {
    showToast("Vui lòng chọn giờ hợp lệ.", "error");
    return;
  }
  if (!/^\d{1,2}$/u.test(intervalValue) || !Number.isInteger(intervalMinutes) || intervalMinutes < 0 || intervalMinutes > 59) {
    showToast("Số phút tăng phải từ 0 đến 59.", "error");
    return;
  }

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const clipboardValue = `${timeMatch[1]}${timeMatch[2]}`;
  const button = $("copy-schedule-time");
  button.disabled = true;

  try {
    await navigator.clipboard.writeText(clipboardValue);
  } catch {
    showToast("Không thể copy thời gian. Vui lòng kiểm tra quyền clipboard.", "error");
    button.disabled = false;
    return;
  }

  const nextTotalMinutes = (hours * 60 + minutes + intervalMinutes) % 1440;
  const nextHours = String(Math.floor(nextTotalMinutes / 60)).padStart(2, "0");
  const nextMinutes = String(nextTotalMinutes % 60).padStart(2, "0");
  state.postQueueCopyTime = `${nextHours}:${nextMinutes}`;
  if (intervalValue.length === 1) state.postQueueCopyInterval = intervalValue.padStart(2, "0");
  renderScheduleControls();
  button.disabled = false;
  showToast(`Đã copy ${clipboardValue}. Mốc tiếp theo: ${state.postQueueCopyTime}`, "success");
  void persistSchedulePreferences().catch(() => {
    showToast("Đã copy thời gian nhưng không lưu được thiết lập.", "error");
  });
}

function prepareData(snapshot, uiPreferences = {}) {
  if (!snapshot?.payload || !Array.isArray(snapshot.payload.products)) {
    throw new Error("Không tìm thấy dữ liệu Local.");
  }

  const settings = snapshot.payload.settings || {};
  const preferences = snapshot.devicePreferences || {};
  state.products = snapshot.payload.products
    .filter((item) => item && typeof item === "object" && ["technology", "realEstate", "rental", "propertyRental"].includes(item.contentType) && item.isDone !== true)
    .map((product) => ({
      ...product,
      images: Array.isArray(product.images)
        ? product.images.filter((image) => image && typeof image.dataUrl === "string" && image.dataUrl.trim())
        : [],
      internalImages: Array.isArray(product.internalImages)
        ? product.internalImages.filter((image) => image && typeof image.dataUrl === "string" && image.dataUrl.trim())
        : [],
      category: String(product.category || "").trim() || "Chưa phân loại"
    }));
  state.settings = settings;
  state.includeSocialTags = typeof preferences.includeSocialTags === "boolean"
    ? preferences.includeSocialTags
    : true;
  state.isCopyNfkcEnabled = preferences.isCopyNfkcEnabled === true;
  state.autoCopyShareMode = preferences.autoCopyShareMode === "comment" ? "comment" : "post";
  state.devicePlatform = preferences.devicePlatform === "ios" ? "ios" : "android";
  state.postQueueCopyTime = isValidClockTime(uiPreferences.postQueueCopyTime)
    ? uiPreferences.postQueueCopyTime
    : new Date().toTimeString().slice(0, 5);
  state.postQueueCopyInterval = /^\d{1,2}$/u.test(String(uiPreferences.postQueueCopyInterval ?? "00"))
    && Number(uiPreferences.postQueueCopyInterval ?? "00") <= 59
    ? String(uiPreferences.postQueueCopyInterval ?? "00").padStart(2, "0")
    : "00";
  renderScheduleControls();
  $("nfkc-toggle").checked = state.isCopyNfkcEnabled;
  $("social-tags-toggle").checked = state.includeSocialTags;
  state.contactOptions = Array.isArray(settings.contactOptions)
    ? settings.contactOptions.filter((option) => option && typeof option.id === "string" && typeof option.text === "string")
    : [];
  state.selectedContactId = String(
    uiPreferences.selectedContactId || preferences.selectedContactId || ""
  );
  state.sourceOrigin = snapshot.sourceOrigin || "";
  state.syncedAt = snapshot.syncedAt || snapshot.cachedAt || "";

  rebuildCategories();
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


function clearPostingDataForApiGuard() {
  state.products = [];
  state.settings = {};
  state.contactOptions = [];
  state.selected = [];
  state.queue = [];
  state.confirmed.clear();
  state.categories = [];
  state.contactText = "";
  state.currentPostText = "";
  state.sourceOrigin = "";
  state.isProcessing = false;
  renderCategories();
  showView("categories-view");
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  $("categories").textContent = "Không có dữ liệu.";
}
let apiGuardLocked = true;
let apiGuardRevision = -1;

function handleApiGuardEvent(event) {
  if (event.type === "connection") {
    if (!event.connected && !apiGuardLocked) {
      /* Keep last confirmed state; transport loss is not a lock command. */
    }
    return;
  }
  const guard = event.state;
  if (!guard || !Number.isSafeInteger(guard.revision) || guard.revision <= apiGuardRevision) return;
  apiGuardRevision = guard.revision;

  if (guard.enabled) {
    apiGuardLocked = true;
    
    clearPostingDataForApiGuard();
    updateConnectionText("Không có dữ liệu.");
    return;
  }

  const wasLocked = apiGuardLocked;
  apiGuardLocked = false;
  
  if (wasLocked) {
    updateConnectionText("Đã mở khóa · Đang đồng bộ dữ liệu...");
    void loadData();
  }
}

async function loadData() {
  if (apiGuardLocked || window.SevenTeckApi.isApiGuardLocked()) return;
  if (state.isSyncing) return;
  state.isSyncing = true;
  $("refresh").disabled = true;
  updateConnectionText("Đang tải từ API 7Teck...");
  $("categories").textContent = "Đang tải dữ liệu sản phẩm...";
  try {
    const [snapshot, uiPreferences] = await Promise.all([
      window.SevenTeckApi.fetchSnapshot(),
      readUiPreferences()
    ]);
    prepareData(snapshot, uiPreferences);
    updateConnectionText(`${state.products.length} sản phẩm chưa DONE · API`);
    if (!state.products.length) {
      $("categories").textContent = "API không có sản phẩm chưa DONE đủ điều kiện.";
    }
  } catch (error) {
    updateConnectionText("Không tải được API");
    $("categories").textContent = error instanceof Error ? error.message : "Không thể tải dữ liệu API.";
  } finally {
    state.isSyncing = false;
    $("refresh").disabled = false;
  }
}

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
    empty.textContent = "Không có sản phẩm chưa DONE.";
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
      const activeRow = [...$("order-list").children].find((row) => row.querySelector(".name")?.textContent === category.name);
      if (activeRow) activeRow.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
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
      .filter((product) => product.contentType === state.activeContentType
        && normalize(categoryOf(product)) === normalize(category))
      .sort((first, second) => {
        const firstPrice = Number(first.price) > 0 ? Number(first.price) : Number.MAX_SAFE_INTEGER;
        const secondPrice = Number(second.price) > 0 ? Number(second.price) : Number.MAX_SAFE_INTEGER;
        return firstPrice - secondPrice || normalize(first.name).localeCompare(normalize(second.name), "vi");
      })
  );
  state.index = 0;
  state.confirmed.clear();
  state.lastProcessed = null;
  state.currentPostText = "";
  if (!state.queue.length) return;
  showView("queue-view");
  renderQueue();
}

function buildSelectedCopyText(product) {
  let content;
  if (state.autoCopyShareMode === "comment") {
    // CMT is always tag-free; Social Tags applies exclusively to POST.
    content = removeSocialTags(buildCommentText(product));
  } else {
    content = buildPostText(product);
  }
  return state.isCopyNfkcEnabled ? content.normalize("NFKC") : content;
}

function renderPreviewPanel(prefix, product, status, postText) {
  const image = document.getElementById(`${prefix}-image`);
  const name = document.getElementById(`${prefix}-name`);
  const statusLabel = document.getElementById(`${prefix}-status`);
  const text = document.getElementById(`${prefix}-post`);
  const copyButton = document.getElementById(`${prefix}-copy`);
  const detailsButton = document.getElementById(`${prefix}-details`);
  const side = prefix === "preview-left" ? "left" : "right";
  state.previewProducts[side] = product || null;
  if (!product) {
    name.textContent = "Chưa có bài"; statusLabel.textContent = "Đang chờ";
    image.removeAttribute("src"); image.classList.add("hidden");
    text.textContent = "Không còn sản phẩm trong hàng đợi.";
    copyButton.disabled = true; detailsButton.disabled = true; return;
  }
  name.textContent = product.name || "Sản phẩm chưa có tên"; statusLabel.textContent = status;
  const firstImage = product.images?.[0];
  if (firstImage?.dataUrl) { image.src = firstImage.dataUrl; image.alt = `Ảnh ${product.name || "sản phẩm"}`; image.classList.remove("hidden"); }
  else { image.removeAttribute("src"); image.classList.add("hidden"); }
  text.textContent = postText || "Sản phẩm chưa có nội dung bài đăng.";
  copyButton.disabled = false; detailsButton.disabled = false;
  copyButton.textContent = state.autoCopyShareMode === "comment" ? "Copy Cmt" : "Copy Post";
}

function renderPostText() {
  const product = state.queue[state.index]; if (!product) return;
  state.currentPostText = buildSelectedCopyText(product);
  $("contact-text").textContent = state.contactText || "Chưa có nội dung liên hệ.";
}

function renderQueue() {
  const product = state.queue[state.index]; if (!product) return;
  $("queue-category").textContent = categoryOf(product).toLocaleUpperCase("vi");
  $("queue-counter").textContent = `${state.index + 1} / ${state.queue.length}`;
  renderPostText();
  const previousProduct = state.lastProcessed?.product || null;
  const leftProduct = state.isProcessing ? product : (previousProduct || product);
  const rightProduct = state.isProcessing ? (state.queue[state.index + 1] || null) : (previousProduct ? product : (state.queue[state.index + 1] || null));
  const leftStatus = state.isProcessing ? "Đang tải ảnh..." : previousProduct ? state.lastProcessed.status : "Đang chờ xác nhận";
  const leftPost = state.isProcessing ? state.currentPostText : previousProduct ? state.lastProcessed.postText : state.currentPostText;
  const rightStatus = rightProduct ? (state.isProcessing ? "Chuẩn bị tiếp theo" : previousProduct ? "Chờ xác nhận" : "Bài kế tiếp") : "Đã hết bài kế tiếp";
  renderPreviewPanel("preview-left", leftProduct, leftStatus, leftPost);
  renderPreviewPanel("preview-right", rightProduct, rightStatus, rightProduct ? buildSelectedCopyText(rightProduct) : "");
  $("previous").disabled = state.index === 0 || state.isProcessing;
  $("next").disabled = state.index >= state.queue.length - 1 || state.isProcessing;
  $("confirm").disabled = state.confirmed.has(product._id) || state.isProcessing;
  $("confirm").textContent = state.confirmed.has(product._id) ? "Đã xác nhận" : "Xác nhận + tải ảnh";
  $("queue-status").textContent = state.operationMessage || (state.confirmed.has(product._id) ? "Đã xử lý" : "");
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

async function moveFileBetweenDirectories(sourceDirectory, targetDirectory, filename) {
  const sourceHandle = await sourceDirectory.getFileHandle(filename);
  const sourceFile = await sourceHandle.getFile();
  const targetName = await availableFilename(targetDirectory, filename);
  const targetHandle = await targetDirectory.getFileHandle(targetName, { create: true });
  const writable = await targetHandle.createWritable();
  try {
    await writable.write(sourceFile);
    await writable.close();
  } catch (error) {
    try { await writable.close(); } catch { /* preserve original write error */ }
    await targetDirectory.removeEntry(targetName).catch(() => undefined);
    throw error;
  }
  const copied = await targetHandle.getFile();
  if (copied.size !== sourceFile.size) {
    await targetDirectory.removeEntry(targetName).catch(() => undefined);
    throw new Error(`Xác minh bản sao thất bại: ${filename}`);
  }
  await sourceDirectory.removeEntry(filename);
}

function clearImageManagerObjectUrls() {
  state.imageObjectUrls.forEach((url) => URL.revokeObjectURL(url));
  state.imageObjectUrls.clear();
}

async function readImageDirectoryFiles(directory) {
  const files = [];
  for await (const entry of directory.values()) {
    if (entry.kind !== "file" || !IMAGE_EXTENSION_PATTERN.test(entry.name.trim())) continue;
    const file = await entry.getFile();
    const url = URL.createObjectURL(file);
    state.imageObjectUrls.add(url);
    files.push({ name: entry.name, size: file.size, url });
  }
  return files.sort((first, second) => first.name.localeCompare(second.name, "vi"));
}

function renderImageFileList(container, files, selectedNames) {
  container.replaceChildren();
  if (!files.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Không có ảnh.";
    container.append(empty);
    return;
  }
  files.forEach((file) => {
    const row = document.createElement("div");
    row.className = "image-file-row";
    const image = document.createElement("img");
    image.src = file.url;
    image.alt = "";
    image.loading = "lazy";
    const name = document.createElement("span");
    name.className = "image-file-name";
    name.textContent = file.name;
    name.title = file.name;
    const size = document.createElement("span");
    size.className = "image-file-size";
    size.textContent = `${(file.size / 1024).toFixed(0)} KB`;
    if (state.manualImageSelection) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selectedNames.has(file.name);
      checkbox.setAttribute("aria-label", `Chọn ảnh ${file.name}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedNames.add(file.name);
        else selectedNames.delete(file.name);
        updateImageManagerActions();
      });
      row.append(checkbox);
    }
    row.append(image, name, size);
    container.append(row);
  });
}

function updateImageManagerSelectionText() {
  $("image-manager-selection").textContent =
    `Đã chọn ${state.activeImageNames.size} ảnh hoạt động · ${state.trashImageNames.size} ảnh trong _trash`;
}

function updateImageManagerActions() {
  $("move-images-to-trash").disabled = state.activeImageNames.size === 0;
  $("restore-images").disabled = state.trashImageNames.size === 0;
  $("delete-trash-images").disabled = state.trashImageNames.size === 0;
  updateImageManagerSelectionText();
}

function toggleManualImageSelection() {
  state.manualImageSelection = !state.manualImageSelection;
  if (state.manualImageSelection) {
    state.activeImageNames.clear(); state.trashImageNames.clear();
  } else {
    state.activeImageFiles.forEach((file) => state.activeImageNames.add(file.name));
    state.trashImageFiles.forEach((file) => state.trashImageNames.add(file.name));
  }
  $("manual-image-selection").textContent = state.manualImageSelection ? "Chọn toàn bộ" : "Chọn riêng";
  renderImageFileList($("active-image-files"), state.activeImageFiles, state.activeImageNames);
  renderImageFileList($("trash-image-files"), state.trashImageFiles, state.trashImageNames);
  updateImageManagerActions();
}

function selectAllImageFiles() {
  document.querySelectorAll("#active-image-files .image-file-name").forEach((item) => {
    state.activeImageNames.add(item.textContent || "");
  });
  document.querySelectorAll("#trash-image-files .image-file-name").forEach((item) => {
    state.trashImageNames.add(item.textContent || "");
  });
  updateImageManagerActions();
  $("image-manager-status").textContent = "Đã chọn toàn bộ ảnh trong hai danh sách.";
}

function deselectAllImageFiles() {
  state.activeImageNames.clear();
  state.trashImageNames.clear();
  updateImageManagerActions();
  $("image-manager-status").textContent = "Đã bỏ chọn toàn bộ ảnh.";
}

async function refreshImageManager() {
  const rootHandle = await getWritableImageDirectory();
  if (!rootHandle) throw new Error("Chưa cấp quyền đọc/ghi thư mục ảnh.");
  clearImageManagerObjectUrls();
  const previousActiveNames = new Set(state.activeImageNames);
  const previousTrashNames = new Set(state.trashImageNames);
  const activeFiles = await readImageDirectoryFiles(rootHandle);
  let trashFiles = [];
  try {
    const trashHandle = await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: false });
    trashFiles = await readImageDirectoryFiles(trashHandle);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
  }
  if (!state.manualImageSelection) {
    state.activeImageNames = new Set(activeFiles.map((file) => file.name));
    state.trashImageNames = new Set(trashFiles.map((file) => file.name));
  } else {
    state.activeImageNames = new Set(activeFiles.filter((file) => previousActiveNames.has(file.name)).map((file) => file.name));
    state.trashImageNames = new Set(trashFiles.filter((file) => previousTrashNames.has(file.name)).map((file) => file.name));
  }
  $("active-image-count").textContent = String(activeFiles.length);
  $("trash-image-count").textContent = String(trashFiles.length);
  state.activeImageFiles = activeFiles;
  state.trashImageFiles = trashFiles;
  renderImageFileList($("active-image-files"), activeFiles, state.activeImageNames);
  renderImageFileList($("trash-image-files"), trashFiles, state.trashImageNames);
  updateImageManagerSelectionText();
  $("image-manager-status").textContent = state.manualImageSelection
    ? "Đang chọn thủ công từng ảnh trong danh sách."
    : `Mặc định đã chọn toàn bộ ${activeFiles.length} ảnh hoạt động và ${trashFiles.length} ảnh trong _trash.`;
  updateImageManagerActions();
}

async function moveSelectedImagesToTrash() {
  const rootHandle = await getWritableImageDirectory();
  if (!rootHandle || !state.activeImageNames.size) return;
  const trashHandle = await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: true });
  let moved = 0;
  for (const name of [...state.activeImageNames]) {
    try { await moveFileBetweenDirectories(rootHandle, trashHandle, name); moved += 1; }
    catch { /* keep remaining files available for retry */ }
  }
  $("image-manager-status").textContent = `Đã chuyển ${moved}/${state.activeImageNames.size} ảnh vào _trash.`;
  await refreshImageManager();
}

async function restoreSelectedImages() {
  const rootHandle = await getWritableImageDirectory();
  if (!rootHandle || !state.trashImageNames.size) return;
  const trashHandle = await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: false });
  let restored = 0;
  for (const name of [...state.trashImageNames]) {
    try { await moveFileBetweenDirectories(trashHandle, rootHandle, name); restored += 1; }
    catch { /* keep remaining files available for retry */ }
  }
  $("image-manager-status").textContent = `Đã khôi phục ${restored} ảnh.`;
  await refreshImageManager();
}

async function deleteSelectedTrashImages() {
  const rootHandle = await getWritableImageDirectory();
  if (!rootHandle || !state.trashImageNames.size) return;
  const confirmed = window.confirm(`Xóa vĩnh viễn ${state.trashImageNames.size} ảnh đã chọn?`);
  if (!confirmed) return;
  const trashHandle = await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: false });
  let deleted = 0;
  for (const name of [...state.trashImageNames]) {
    try { await trashHandle.removeEntry(name); deleted += 1; }
    catch { /* keep remaining files available for retry */ }
  }
  $("image-manager-status").textContent = `Đã xóa vĩnh viễn ${deleted} ảnh.`;
  await refreshImageManager();
}

async function openImageManager() {
  try {
    $("image-manager-dialog").showModal();
    await refreshImageManager();
  } catch (error) {
    $("image-manager-status").textContent = error instanceof Error ? error.message : "Không thể đọc thư mục ảnh.";
  }
}

function requestDownload(url, filename) {
  return new Promise((resolve) => {
    let downloadId = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      chrome.downloads.onChanged.removeListener(handleDownloadChange);
      resolve(result);
    };
    const handleDownloadChange = (delta) => {
      if (delta.id !== downloadId || !delta.state?.current) return;
      if (delta.state.current === "complete") finish("complete");
      else if (delta.state.current === "interrupted") finish("interrupted");
    };
    const timeoutId = window.setTimeout(() => finish("timeout"), 120000);
    chrome.downloads.onChanged.addListener(handleDownloadChange);
    chrome.downloads.download({
      url,
      filename,
      conflictAction: "uniquify",
      saveAs: false
    }, (createdId) => {
      if (chrome.runtime.lastError || createdId === undefined) {
        finish("failed");
        return;
      }
      downloadId = createdId;
      chrome.downloads.search({ id: createdId }, (items) => {
        const currentState = items[0]?.state;
        if (currentState === "complete") finish("complete");
        else if (currentState === "interrupted") finish("interrupted");
      });
    });
  });
}

async function downloadImages(images) {
  let completed = 0;
  const failedNames = [];
  const timedOutNames = [];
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
    let result = "failed";
    try { result = await requestDownload(url, filename); } catch { result = "failed"; }
    if (result === "complete") completed += 1;
    else if (result === "timeout") timedOutNames.push(filename);
    else failedNames.push(filename);
  }
  return { completed, failedNames, timedOutNames };
}

async function copySelectedContent(product, textOverride) {
  const text = String(textOverride ?? buildSelectedCopyText(product)).trim();
  if (!text) return false;
  await navigator.clipboard.writeText(text);
  return true;
}

async function confirmCurrent() {
  const product = state.queue[state.index];
  if (!product || state.confirmed.has(product._id) || state.isProcessing) return;
  state.isProcessing = true;
  const currentPostText = state.currentPostText || buildSelectedCopyText(product);
  $("confirm").disabled = true;
  $("confirm").textContent = "Đang xử lý...";
  $("previous").disabled = true;
  $("next").disabled = true;
  $("queue-status").textContent = "Đang xử lý sản phẩm";
  state.operationMessage = "";
  renderQueue();
  state.currentPostText = currentPostText;

  const feedback = [];
  try {
    // Copy trước các thao tác bất đồng bộ để giữ quyền clipboard từ click xác nhận.
    try {
      const label = state.autoCopyShareMode === "comment" ? "Cmt" : "Post";
      feedback.push(await copySelectedContent(product, currentPostText) ? `Đã copy ${label}` : `${label} trống`);
    } catch {
      feedback.push(state.autoCopyShareMode === "comment" ? "Copy Cmt lỗi" : "Copy Post lỗi");
    }

    let archiveResult = { moved: 0, failed: 0, skipped: false };
    if (Array.isArray(product.images) && product.images.length > 0) {
      archiveResult = await archiveLocalImagesToTrash();
      if (archiveResult.moved > 0) feedback.push(`${archiveResult.moved} ảnh cũ → _trash`);
      if (archiveResult.failed > 0) feedback.push(`${archiveResult.failed} ảnh chưa chuyển được`);
      if (archiveResult.skipped) feedback.push("Bỏ qua _trash");
    }

    // Posting queue chỉ tải ảnh public trong images, không đưa internalImages vào Downloads.
    const images = Array.isArray(product.images) ? product.images : [];
    if (images.length === 0) {
      feedback.push("Không có ảnh");
    } else {
      const downloadResult = await downloadImages(images);
      feedback.push(`Tải hoàn tất ${downloadResult.completed}/${images.length} ảnh`);
      if (downloadResult.failedNames.length) {
        feedback.push(`Lỗi ${downloadResult.failedNames.length}: ${downloadResult.failedNames.slice(0, 2).join(", ")}`);
      }
      if (downloadResult.timedOutNames.length) {
        feedback.push(`Chưa xác nhận ${downloadResult.timedOutNames.length} ảnh do quá thời gian chờ`);
      }
    }

    state.confirmed.add(product._id);
    const hasDownloadIssue = feedback.some((item) =>
      item.startsWith("Lỗi") || item.startsWith("Chưa xác nhận")
    );
    const downloadSummary = feedback.find((item) => item.startsWith("Tải hoàn tất"));
    state.lastProcessed = {
      product,
      postText: currentPostText,
      status: hasDownloadIssue ? "Có ảnh lỗi / chưa xác nhận" : downloadSummary || "Đã xử lý",
      details: feedback.join(" · ")
    };
    state.operationMessage = feedback.join(" · ");
    showToast(state.operationMessage, hasDownloadIssue ? "error" : "success");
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
    showToast(state.operationMessage, "error");
  } finally {
    state.isProcessing = false;
    if (!$("queue-view").classList.contains("hidden")) renderQueue();
  }
}

async function handleCopyPost() {
  const product = state.queue[state.index];
  if (!product) return;
  const label = state.autoCopyShareMode === "comment" ? "Cmt" : "Post";
  try {
    const copied = await copySelectedContent(product);
    showToast(copied ? `Đã copy nội dung ${label}.` : `${label} đang trống.`, copied ? "success" : "error");
  } catch {
    showToast(`Không thể copy nội dung ${label}.`, "error");
    window.setTimeout(() => { $("copy-post").textContent = `Copy ${label}`; }, 1100);
  }
}

async function copyPreviewPanel(side) {
  const product = state.previewProducts[side]; if (!product) return;
  const label = state.autoCopyShareMode === "comment" ? "Cmt" : "Post";
  const button = side === "left" ? $("preview-left-copy") : $("preview-right-copy");
  try {
    const panelText = document.getElementById(side === "left" ? "preview-left-post" : "preview-right-post").textContent || "";
    const copied = await copySelectedContent(product, panelText);
    button.textContent = copied ? "Đã copy" : `${label} trống`;
    showToast(copied ? `Đã copy ${label} của ${product.name || "sản phẩm"}.` : `${label} đang trống.`, copied ? "success" : "error");
  } catch { button.textContent = "Copy lỗi"; showToast(`Không thể copy ${label}.`, "error"); }
  window.setTimeout(() => { button.textContent = `Copy ${label}`; }, 1100);
}

function openProductDetails(side) {
  const product = state.previewProducts[side]; if (!product) return;
  $("product-details-title").textContent = product.name || "Chi tiết sản phẩm";
  $("product-details-description").textContent = String(product.description || "").trim() || "Sản phẩm chưa có mô tả.";
  $("product-details-dialog").showModal();
}

async function persistPostingPreferences() {
  state.isCopyNfkcEnabled = $("nfkc-toggle").checked;
  state.includeSocialTags = $("social-tags-toggle").checked;
  const previous = await readUiPreferences();
  await chrome.storage.local.set({
    [UI_PREFERENCES_KEY]: { ...previous, selectedContactId: state.selectedContactId },
    localPageCompatiblePreferencesV2: {
      includeSocialTags: state.includeSocialTags,
      isCopyNfkcEnabled: state.isCopyNfkcEnabled,
      autoCopyShareMode: state.autoCopyShareMode,
      selectedContactId: state.selectedContactId,
      devicePlatform: state.devicePlatform
    }
  });
  renderQueue();
}

$("nfkc-toggle").addEventListener("change", () => void persistPostingPreferences());
$("social-tags-toggle").addEventListener("change", () => void persistPostingPreferences());

$("refresh").addEventListener("click", () => void loadData());
$("link-image-folder").addEventListener("click", linkImageDirectory);
$("open-image-manager").addEventListener("click", () => void openImageManager());
$("close-image-manager").addEventListener("click", () => $("image-manager-dialog").close());
$("image-manager-dialog").addEventListener("close", clearImageManagerObjectUrls);
$("refresh-image-manager").addEventListener("click", () => void refreshImageManager().catch((error) => {
  $("image-manager-status").textContent = error instanceof Error ? error.message : "Không thể làm mới ảnh máy.";
}));
$("move-images-to-trash").addEventListener("click", () => void moveSelectedImagesToTrash());
$("restore-images").addEventListener("click", () => void restoreSelectedImages());
$("delete-trash-images").addEventListener("click", () => void deleteSelectedTrashImages());
$("select-all-images").addEventListener("click", selectAllImageFiles);
$("deselect-all-images").addEventListener("click", deselectAllImageFiles);
$("contact-select").addEventListener("change", (event) => updateSelectedContact(event.currentTarget.value));
$("schedule-time").addEventListener("change", (event) => setScheduleTime(event.currentTarget.value));
$("schedule-interval").addEventListener("input", (event) => setScheduleInterval(event.currentTarget.value));
$("schedule-interval").addEventListener("blur", () => {
  if (state.postQueueCopyInterval.length === 1) {
    state.postQueueCopyInterval = state.postQueueCopyInterval.padStart(2, "0");
    renderScheduleControls();
    void persistSchedulePreferences();
  }
});
$("schedule-interval").addEventListener("focus", (event) => event.currentTarget.select());
$("copy-schedule-time").addEventListener("click", () => void copyAndAdvanceScheduleTime());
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
window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;

  if (event.data?.type === "7teck:content-type-change" && typeof event.data.contentType === "string") {
    if (!["technology", "realEstate", "rental", "propertyRental"].includes(event.data.contentType)) return;
    if (state.activeContentType === event.data.contentType) return;
    state.activeContentType = event.data.contentType;
    rebuildCategories();
    return;
  }

  if (event.data?.type !== "7teck:select-category" || typeof event.data.category !== "string") return;
  const target = state.categories.find((item) => normalize(item.name) === normalize(event.data.category));
  if (!target) return;
  state.selected = [target.name];
  renderCategories();
  startQueue();
});

$("finish").addEventListener("click", () => {
  state.selected = [];
  state.queue = [];
  state.confirmed.clear();
  state.operationMessage = "";
  renderCategories();
  showView("categories-view");
});

window.addEventListener("pagehide", () => clearImageManagerObjectUrls(), { once: true });

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes.localPageCompatiblePreferencesV2) return;
  const preferences = changes.localPageCompatiblePreferencesV2.newValue;
  const nextMode = preferences?.autoCopyShareMode === "comment" ? "comment" : "post";
  if (nextMode === state.autoCopyShareMode) return;
  state.autoCopyShareMode = nextMode;
  if (state.queue.length) renderQueue();
});

window.SevenTeckApi.subscribeApiGuardEvents(handleApiGuardEvent);
renderScheduleControls();
void loadDirectoryHandle();

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const openDialogs = [...document.querySelectorAll("dialog[open]")];
  const activeDialog = openDialogs.at(-1);
  if (activeDialog) {
    event.preventDefault();
    event.stopPropagation();
    if (typeof activeDialog.close === "function") activeDialog.close();
    return;
  }
  if (!$("queue-view").classList.contains("hidden") && !state.isProcessing) {
    event.preventDefault();
    showView("categories-view");
  }
}, true);


/* Lightweight depth + parallax: pointer and scroll only update CSS variables. */
(() => {
  const app = document.querySelector(".app");
  if (!app || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let frame = 0;
  let pointerX = 0;
  let pointerY = 0;
  let scrollY = 0;
  const apply = () => {
    frame = 0;
    app.style.setProperty("--pointer-x", `${pointerX}px`);
    app.style.setProperty("--pointer-y", `${pointerY}px`);
    app.style.setProperty("--scroll-depth", `${scrollY}px`);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(apply); };
  app.addEventListener("pointermove", (event) => {
    const bounds = app.getBoundingClientRect();
    pointerX = Math.round((event.clientX - bounds.left - bounds.width / 2) * 0.018);
    pointerY = Math.round((event.clientY - bounds.top - bounds.height / 2) * 0.018);
    schedule();
  }, { passive: true });
  app.addEventListener("pointerleave", () => { pointerX = 0; pointerY = 0; schedule(); }, { passive: true });
  app.addEventListener("scroll", (event) => {
    const target = event.target;
    if (target instanceof HTMLElement) scrollY = Math.round(target.scrollTop * 0.12);
    schedule();
  }, true);
  window.addEventListener("pagehide", () => { if (frame) cancelAnimationFrame(frame); }, { once: true });
})();
