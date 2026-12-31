const SNAPSHOT_FILTER_REVISION = 3;
const CONTENT_TYPE_PROPERTY = new Set(["realEstate", "rental", "propertyRental"]);
const PAGE_SIZE = 60;
const CONTENT_TYPE_ORDER = ["technology", "realEstate", "rental", "propertyRental", "toys"];
const MAX_DRAG_IMAGE_CACHE = 3;
const dragImageFileCache = new Map();
const dragImageRequests = new Map();

const state = {
  products: [],
  filteredProducts: [],
  categories: [],
  activeCategory: "",
  activeContentType: "technology",
  settings: { commonDescription: "", contactOptions: [], categoryOrder: [] },
  selectedContactId: "",
  activeImageNames: new Set(),
  trashImageNames: new Set(),
  imageObjectUrls: new Set(),
  directoryHandle: null,
  preferences: { isCopyNfkcEnabled: false, includeSocialTags: true, autoCopyShareMode: "post", selectedContactId: "", devicePlatform: "android" },
  sourceOrigin: "",
  renderedCount: PAGE_SIZE,
  isSyncing: false,
  emptyMessage: "Mở website Local và nhấn Đồng bộ để tải dữ liệu.",
};

const $ = (id) => document.getElementById(id);
const productGrid = $("product-grid");
const searchInput = $("search-input");

function setConnection(message) {
  $("connection").textContent = message;
}

function setActionStatus(message, type = "info") {
  const container = $("toast-container");
  if (!container || !message) return;
  const toast = createElement("div", `toast toast-${type}`, message);
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  container.append(toast);
  window.setTimeout(() => {
    toast.classList.add("toast-leaving");
    window.setTimeout(() => toast.remove(), 180);
  }, 820);
}

function compactSearchText(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("vi")
    .replace(/đ/gu, "d")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function normalizeCategoryName(value) {
  return String(value ?? "").trim().replace(/\s+/gu, " ") || "Chưa phân loại";
}

function normalizeCategoryKey(value) {
  return normalizeCategoryName(value).toLowerCase().replace(/\s+/gu, " ");
}

function getSearchableFields(product) {
  return [
    product.name,
    product.description,
    product.realEstateComment,
    product.priceText,
    product.category,
    product.contentType
  ];
}

function getSelectedContactText() {
  const selected = state.settings.contactOptions.find(
    (option) => option.id === state.selectedContactId
  );
  return selected?.text?.trim() || "";
}

function removeSocialTags(value) {
  return String(value ?? "")
    .replace(/#[\p{L}\p{N}_]+/gu, "")
    .split(/\r?\n/u)
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function composeCopyText(value, contactText) {
  const cleanValue = removeSocialTags(value);
  const cleanContactText = String(contactText ?? "").trim();
  const sections = cleanValue ? [cleanValue] : [];

  if (cleanContactText && !sections.join("\n\n").endsWith(cleanContactText)) {
    sections.push(cleanContactText);
  }

  return sections.join("\n\n");
}

function normalizeCommentPrice(priceText) {
  const cleanPrice = String(priceText ?? "")
    .trim()
    .replace(/^📌?\s*giá\s*:\s*/iu, "")
    .trim();

  if (!cleanPrice || /liên\s*hệ/iu.test(cleanPrice)) return cleanPrice;

  const normalizedPrice = cleanPrice
    .replace(/\s*(triệu|trieu)\s*$/iu, "tr")
    .replace(/\s*tr\s*$/iu, "tr")
    .replace(/,/g, ".")
    .replace(/\s+/g, "");

  return /tr$/iu.test(normalizedPrice) ? normalizedPrice : `${normalizedPrice}tr`;
}

function normalizeRealEstateCommentPrice(priceText) {
  return String(priceText ?? "")
    .trim()
    .replace(/^(?:💰|📌)?\s*giá(?:\s*bán)?\s*:\s*/iu, "")
    .trim();
}

function formatCommentPriceTypography(priceText) {
  const digitMap = {
    "0": "𝟎", "1": "𝟏", "2": "𝟐", "3": "𝟑", "4": "𝟒",
    "5": "𝟓", "6": "𝟔", "7": "𝟕", "8": "𝟖", "9": "𝟗"
  };

  return String(priceText ?? "")
    .replace(/[0-9]/gu, (digit) => digitMap[digit] ?? digit)
    .replace(/tr/giu, "𝐭𝐫");
}

function appendContactTextWithoutTransformingContent(value, contactText) {
  const cleanContactText = String(contactText ?? "").trim();
  if (!cleanContactText || value.endsWith(cleanContactText)) return value;
  if (!value) return cleanContactText;
  return `${value}\n\n${cleanContactText}`;
}

function buildCommentContentText(product) {
  const cleanTitle = String(product.name ?? "").trim();
  const description = String(product.description ?? "").trim()
    || String(state.settings.commonDescription ?? "").trim();
  const contactText = getSelectedContactText();

  if (CONTENT_TYPE_PROPERTY.has(product.contentType)) {
    const realEstatePrice = formatCommentPriceTypography(
      normalizeRealEstateCommentPrice(product.priceText)
    );
    const heading = [
      cleanTitle,
      realEstatePrice ? `GIÁ ${realEstatePrice}` : ""
    ].filter(Boolean).join(" - ");
    const sections = [];

    if (heading) sections.push(heading);
    if (product.realEstateComment) sections.push(product.realEstateComment);

    return appendContactTextWithoutTransformingContent(
      sections.join("\n\n"),
      contactText
    );
  }

  const commentPrice = formatCommentPriceTypography(
    normalizeCommentPrice(product.priceText)
  );
  const bulletLines = description
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => /^[+•]/u.test(line));
  const headingLines = [
    cleanTitle,
    commentPrice ? `📌Giá: ${commentPrice}` : ""
  ].filter(Boolean).join("\n");
  const content = [headingLines, bulletLines.length > 0 ? bulletLines.join("\n") : ""]
    .filter(Boolean)
    .join("\n\n");

  return composeCopyText(content, contactText);
}

function applyCopyPreferences(value, socialTagSource = value, allowSocialTags = true) {
  let output = removeSocialTags(value);
  if (allowSocialTags && state.preferences.includeSocialTags) {
    const uniqueTags = new Map();
    for (const tag of String(socialTagSource).match(/#[\p{L}\p{N}_]+/gu) || []) {
      const key = tag.toLocaleLowerCase("vi-VN");
      if (!uniqueTags.has(key)) uniqueTags.set(key, tag);
    }
    const tags = [...uniqueTags.values()];
    for (let index = tags.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [tags[index], tags[randomIndex]] = [tags[randomIndex], tags[index]];
    }
    if (tags.length) output = `${output}\n\n${tags.slice(0, 5).join(" ")}`.trim();
  }
  return state.preferences.isCopyNfkcEnabled ? output.normalize("NFKC") : output;
}

function buildPostText(product) {
  const description = String(product.description ?? "").trim() || String(state.settings.commonDescription ?? "").trim();
  const content = appendContactTextWithoutTransformingContent(description, getSelectedContactText());
  return applyCopyPreferences(content, description);
}

function prepareSnapshot(snapshot) {
  state.preferences = {
    isCopyNfkcEnabled: snapshot.devicePreferences?.isCopyNfkcEnabled === true,
    includeSocialTags: snapshot.devicePreferences?.includeSocialTags !== false,
    autoCopyShareMode: snapshot.devicePreferences?.autoCopyShareMode === "comment" ? "comment" : "post",
    selectedContactId: typeof snapshot.devicePreferences?.selectedContactId === "string" ? snapshot.devicePreferences.selectedContactId : "",
    devicePlatform: snapshot.devicePreferences?.devicePlatform === "ios" ? "ios" : "android"
  };
  $("nfkc-toggle").checked = state.preferences.isCopyNfkcEnabled;
  $("social-tags-toggle").checked = state.preferences.includeSocialTags;
  state.emptyMessage = "Mở website Local và nhấn Đồng bộ để tải dữ liệu.";
  const payload = snapshot?.payload;
  if (!payload || !Array.isArray(payload.products)) {
    throw new Error("Snapshot Product Gallery không hợp lệ.");
  }

  state.products = payload.products
    .filter((product) => product && typeof product._id === "string" && product.isDone !== true && ["technology", "realEstate", "rental", "propertyRental", "toys"].includes(product.contentType))
    .map((product) => ({
      ...product,
      images: Array.isArray(product.images) ? product.images : [],
      internalImages: Array.isArray(product.internalImages) ? product.internalImages : [],
      mainImage: product.mainImage?.dataUrl
        ? { ...product.mainImage, dataUrl: product.mainImage.dataUrl.trim() }
        : (Array.isArray(product.images) ? product.images[0] : null) || null,
      price: typeof product.price === "number" && Number.isFinite(product.price) ? product.price : 0,
      priceText: typeof product.priceText === "string" ? product.priceText : "",
      description: typeof product.description === "string" ? product.description : "",
      realEstateComment: typeof product.realEstateComment === "string" ? product.realEstateComment : "",
      category: normalizeCategoryName(product.category),
      isDone: product.isDone === true,
      searchIndex: getSearchableFields(product).map(compactSearchText)
    }));

  const sourceSettings = payload.settings || {};
  state.settings = {
    commonDescription: typeof sourceSettings.commonDescription === "string"
      ? sourceSettings.commonDescription
      : "",
    contactOptions: Array.isArray(sourceSettings.contactOptions)
      ? sourceSettings.contactOptions.filter(
          (item) => item && typeof item.id === "string" && typeof item.text === "string"
        )
      : [],
    categoryOrder: Array.isArray(sourceSettings.categoryOrder)
      ? sourceSettings.categoryOrder.filter((category) => typeof category === "string" && category.trim())
      : []
  };
  state.selectedContactId = state.preferences.selectedContactId;
  renderContactOptions();
  state.sourceOrigin = typeof snapshot.sourceOrigin === "string" ? snapshot.sourceOrigin : "";

  // Select the first content type that actually contains products.
  state.activeContentType = CONTENT_TYPE_ORDER.find((type) =>
    state.products.some((product) => product.contentType === type)
  ) || CONTENT_TYPE_ORDER[0];
  $("content-type-filter").value = state.activeContentType;
  buildCategoryList();
  state.activeCategory = state.categories[0] || "";
  window.parent.postMessage({ type: "7teck:content-type-change", contentType: state.activeContentType }, location.origin);

  const syncedAt = snapshot.syncedAt ? new Date(snapshot.syncedAt) : null;
  const syncedLabel = syncedAt && !Number.isNaN(syncedAt.getTime())
    ? ` · ${syncedAt.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}`
    : "";
  setConnection(`${state.products.length} sản phẩm${syncedLabel}`);
  applySearch();
}

function buildCategoryList() {
  const discovered = new Map();
  const scopedProducts = state.products.filter(
    (product) => product.contentType === state.activeContentType
  );
  scopedProducts.forEach((product) => {
    const category = normalizeCategoryName(product.category);
    const key = normalizeCategoryKey(category);
    if (!discovered.has(key)) discovered.set(key, category);
  });

  const ordered = [];
  const orderedKeys = new Set();
  state.settings.categoryOrder.forEach((category) => {
    const key = normalizeCategoryKey(category);
    const discoveredCategory = discovered.get(key);
    if (discoveredCategory && !orderedKeys.has(key)) {
      ordered.push(discoveredCategory);
      orderedKeys.add(key);
    }
  });

  discovered.forEach((category, key) => {
    if (!orderedKeys.has(key)) {
      ordered.push(category);
      orderedKeys.add(key);
    }
  });

  state.categories = ordered;
  if (!orderedKeys.has(normalizeCategoryKey(state.activeCategory))) {
    state.activeCategory = ordered[0] || "";
  }
}

function sortProductsLikeLocalPage(products) {
  const categoryIndexes = new Map(
    state.settings.categoryOrder.map((category, index) => [normalizeCategoryKey(category), index])
  );

  return [...products].sort((first, second) => {
    const firstCategory = normalizeCategoryKey(first.category);
    const secondCategory = normalizeCategoryKey(second.category);
    const orderDiff =
      (categoryIndexes.get(firstCategory) ?? Number.MAX_SAFE_INTEGER) -
      (categoryIndexes.get(secondCategory) ?? Number.MAX_SAFE_INTEGER);
    if (orderDiff !== 0) return orderDiff;

    const categoryDiff = firstCategory.localeCompare(secondCategory, "vi");
    if (categoryDiff !== 0) return categoryDiff;

    const doneDiff = Number(first.isDone) - Number(second.isDone);
    if (doneDiff !== 0) return doneDiff;

    const firstPrice = first.price > 0 ? first.price : Number.MAX_SAFE_INTEGER;
    const secondPrice = second.price > 0 ? second.price : Number.MAX_SAFE_INTEGER;
    const priceDiff = firstPrice - secondPrice;
    if (priceDiff !== 0) return priceDiff;

    const firstName = String(first.name).trim().toLowerCase().replace(/\s+/gu, " ");
    const secondName = String(second.name).trim().toLowerCase().replace(/\s+/gu, " ");
    return firstName.localeCompare(secondName, "vi");
  });
}


function clearProductsForApiGuard() {
  state.products = [];
  state.filteredProducts = [];
  state.categories = [];
  state.settings = { commonDescription: "", contactOptions: [], categoryOrder: [] };
  state.selectedContactId = "";
  state.sourceOrigin = "";
  state.activeCategory = "";
  state.renderedCount = PAGE_SIZE;
  renderCategoryTabs();
  renderProducts();
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  $("empty-state").textContent = "Không có dữ liệu.";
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
    
    clearProductsForApiGuard();
    setConnection("Không có dữ liệu.");
    return;
  }

  const wasLocked = apiGuardLocked;
  apiGuardLocked = false;
  
  if (wasLocked) {
    setConnection("Đã mở khóa · Đang đồng bộ dữ liệu...");
    void loadSnapshot();
  }
}

async function loadSnapshot() {
  if (apiGuardLocked || window.SevenTeckApi.isApiGuardLocked()) return;
  if (state.isSyncing) return;
  state.isSyncing = true;
  $("refresh").disabled = true;
  setConnection("Đang tải từ API 7Teck...");
  try {
    const [snapshot, storedPreferences] = await Promise.all([
      window.SevenTeckApi.fetchSnapshot(),
      chrome.storage.local.get("localPageCompatiblePreferencesV2")
    ]);
    const extensionPreferences = storedPreferences.localPageCompatiblePreferencesV2;
    prepareSnapshot({
      ...snapshot,
      devicePreferences: {
        ...(snapshot.devicePreferences || {}),
        ...(extensionPreferences && typeof extensionPreferences === "object" ? extensionPreferences : {})
      }
    });
    state.emptyMessage = "Không có sản phẩm thuộc bộ lọc hiện tại.";
    if (!state.products.length) $("empty-state").textContent = state.emptyMessage;
    setConnection(`${state.products.length} sản phẩm · API 7Teck`);
  } catch (error) {
    setConnection("Không tải được API");
    state.emptyMessage = error instanceof Error ? error.message : "Không thể tải dữ liệu API.";
    $("empty-state").textContent = state.emptyMessage;
    setActionStatus(state.emptyMessage, "error");
  } finally {
    state.isSyncing = false;
    $("refresh").disabled = false;
  }
}

function applySearch() {
  const query = compactSearchText(searchInput.value);
  const activeCategoryKey = normalizeCategoryKey(state.activeCategory);
  const matchedProducts = state.products.filter((product) => {
    const matchesContentType = product.contentType === state.activeContentType;
    const matchesCategory =
      Boolean(state.activeCategory) &&
      normalizeCategoryKey(product.category) === activeCategoryKey;
    const matchesKeyword =
      !query || product.searchIndex.some((field) => field.includes(query));
    return matchesContentType && matchesCategory && matchesKeyword;
  });

  state.filteredProducts = sortProductsLikeLocalPage(matchedProducts);
  state.renderedCount = PAGE_SIZE;
  renderCategoryTabs();
  renderProducts();
}

function selectCategory(category) {
  state.activeCategory = category;
  searchInput.value = "";
  $("clear-search").classList.add("hidden");
  applySearch();
  const activeTab = [...$("category-tabs").children].find((tab) => tab.getAttribute("aria-pressed") === "true");
  if (activeTab) activeTab.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "nearest",
    inline: "center"
  });
}

function renderCategoryTabs() {
  const container = $("category-tabs");
  container.replaceChildren();
  const fragment = document.createDocumentFragment();
  state.categories.forEach((category) => {
    const button = createElement("button", "category-tab", category);
    button.type = "button";
    button.setAttribute(
      "aria-pressed",
      String(normalizeCategoryKey(state.activeCategory) === normalizeCategoryKey(category))
    );
    button.addEventListener("click", () => selectCategory(category));
    fragment.append(button);
  });

  container.append(fragment);
}

function createElement(tagName, className, text) {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createProductCard(product) {
  const card = createElement("article", "product-card");
  const imageWrap = createElement("div", "product-image-wrap");

  if (product.mainImage?.dataUrl) {
    const image = createElement("img", "product-image");
    const mainImage = product.mainImage?.dataUrl ? product.mainImage : null;
    const imageUrl = resolveImageUrl(mainImage?.dataUrl || "");
    const draggableImage = mainImage && isServerImageUrl(imageUrl) ? mainImage : null;
    image.src = imageUrl;
    image.alt = "Ảnh đại diện sản phẩm";
    image.title = "Rê chuột, giữ và kéo ảnh vào ô nhập để chèn ảnh";
    image.draggable = Boolean(draggableImage);
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";

    if (draggableImage) {
      imageWrap.classList.add("drag-image-source");
      image.addEventListener("pointerenter", () => {
        void prepareImageForDrag(product, draggableImage);
      }, { passive: true });
      image.addEventListener("dragstart", (event) => handleMainImageDragStart(event, product, draggableImage));
      image.addEventListener("dragend", () => imageWrap.classList.remove("is-dragging"));
    }

    image.addEventListener("error", () => {
      image.remove();
      imageWrap.classList.remove("drag-image-source");
      imageWrap.append(createElement("span", "no-image", "Không tải được ảnh"));
    }, { once: true });
    imageWrap.append(image);
  } else {
    imageWrap.append(createElement("span", "no-image", "Chưa có ảnh đại diện"));
  }

  const info = createElement("div", "product-info");
  const name = createElement("h2", "product-name", product.name || "Chưa có tên sản phẩm");
  name.title = product.name || "Chưa có tên sản phẩm";
  const price = createElement("p", "product-price", product.priceText.trim() || "Chưa có giá");
  info.append(name, price);
  if (product.status) info.append(createElement("span", "product-status", product.status));

  const actions = createElement("div", "product-actions");
  const imageButton = createElement("button", "product-action copy-image", "Copy ảnh");
  imageButton.type = "button";
  imageButton.disabled = !getServerImage(product);
  imageButton.title = "Copy ảnh từ Server Images";
  imageButton.addEventListener("click", () => void handleCopyMainImage(product, imageButton));

  const commentButton = createElement("button", "product-action copy-comment", "Cmt");
  commentButton.type = "button";
  commentButton.draggable = true;
  commentButton.title = "Nhấn để copy hoặc giữ chuột và kéo toàn bộ Cmt vào ô nhập";
  commentButton.setAttribute("aria-label", "Copy hoặc kéo toàn bộ nội dung Cmt của sản phẩm");
  commentButton.addEventListener("click", () => void handleCopyComment(product, commentButton));
  commentButton.addEventListener("dragstart", (event) => handleCommentDragStart(event, product));
  commentButton.addEventListener("dragend", () => commentButton.classList.remove("is-dragging"));

  const postCopyButton = createElement("button", "product-action post-copy-action", "Copy Post");
  postCopyButton.type = "button";
  postCopyButton.addEventListener("click", () => {
    void handleCopyText(buildPostText(product), postCopyButton, "Đã copy Post của sản phẩm.");
  });

  const detailButton = createElement("button", "product-action", "Chi tiết");
  detailButton.type = "button";
  detailButton.title = "Xem nội dung Cmt hoàn chỉnh kèm liên hệ";
  detailButton.addEventListener("click", () => showProductDetails(product));

  const postButton = createElement("button", "product-action post-action", "Soạn");
  postButton.type = "button";
  postButton.title = "Mở danh mục này trong Posting";
  postButton.addEventListener("click", () => {
    window.parent.postMessage({ type: "7teck:open-posting", category: product.category, contentType: state.activeContentType }, location.origin);
  });

  const downloadButton = createElement("button", "product-action download-action", "Tải ảnh");
  downloadButton.type = "button";
  downloadButton.disabled = product.images.length === 0;
  downloadButton.title = "Chuyển toàn bộ ảnh cũ vào _trash, sau đó lưu ảnh mới trực tiếp vào thư mục Ảnh máy";
  downloadButton.addEventListener("click", () => void downloadProductImages(product, downloadButton));

  actions.append(imageButton, commentButton, postCopyButton, detailButton, postButton, downloadButton);
  card.append(imageWrap, info, actions);
  return card;
}

function renderProducts() {
  productGrid.replaceChildren();
  const productsToRender = state.filteredProducts.slice(0, state.renderedCount);
  const fragment = document.createDocumentFragment();

  productsToRender.forEach((product) => fragment.append(createProductCard(product)));
  productGrid.append(fragment);

  const activeLabel = state.activeCategory || "Chưa có danh mục";
  $("result-count").textContent = `${state.filteredProducts.length}/${state.products.length} · ${activeLabel}`;
  const hasProducts = state.filteredProducts.length > 0;
  $("empty-state").classList.toggle("hidden", hasProducts);
  if (!state.products.length) {
    $("empty-state").textContent = state.emptyMessage;
  } else if (!hasProducts) {
    $("empty-state").textContent = "Không tìm thấy sản phẩm phù hợp.";
  }

  const hasMore = state.renderedCount < state.filteredProducts.length;
  $("load-more").classList.toggle("hidden", !hasMore);
  $("load-more").textContent = `Hiện thêm ${Math.min(PAGE_SIZE, state.filteredProducts.length - state.renderedCount)}`;
}

function imageFileExtension(image) {
  const mimeExtension = String(image.type || "").split("/").at(-1)?.replace(/[^a-z0-9]/giu, "").toLowerCase();
  if (mimeExtension) return mimeExtension === "jpeg" ? "jpg" : mimeExtension;
  const nameExtension = String(image.name || "").split(".").at(-1)?.replace(/[^a-z0-9]/giu, "").toLowerCase();
  return nameExtension || "jpg";
}

const DIRECTORY_DATABASE = "local-posting-extension-files";
const DIRECTORY_STORE = "handles";
const DIRECTORY_HANDLE_KEY = "image-directory";
const IMAGE_TRASH_DIRECTORY = "_trash";
const IMAGE_EXTENSION_PATTERN = /\.(?:avif|bmp|gif|jpe?g|png|svg|tiff?|webp|heic|heif)$/iu;

function openImageDirectoryDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DIRECTORY_DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DIRECTORY_STORE)) request.result.createObjectStore(DIRECTORY_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Không mở được kho thư mục ảnh máy."));
  });
}

async function readImageDirectoryHandle() {
  const database = await openImageDirectoryDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(DIRECTORY_STORE, "readonly").objectStore(DIRECTORY_STORE).get(DIRECTORY_HANDLE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Không đọc được thư mục ảnh máy đã liên kết."));
    });
  } finally { database.close(); }
}

async function saveImageDirectoryHandle(handle) {
  const database = await openImageDirectoryDatabase();
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(DIRECTORY_STORE, "readwrite");
      transaction.objectStore(DIRECTORY_STORE).put(handle, DIRECTORY_HANDLE_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error("Không lưu được thư mục ảnh máy."));
      transaction.onabort = () => reject(transaction.error || new Error("Không lưu được thư mục ảnh máy."));
    });
  } finally { database.close(); }
}

async function chooseImageDirectory() {
  if (typeof window.showDirectoryPicker !== "function") throw new Error("Chrome chưa hỗ trợ chọn thư mục Ảnh máy.");
  const handle = await window.showDirectoryPicker({ id: "7teck-products-image-directory", mode: "readwrite", startIn: "downloads" });
  await saveImageDirectoryHandle(handle);
  state.directoryHandle = handle;
  return handle;
}

async function getWritableImageDirectory({ requestPermission = false } = {}) {
  let handle = state.directoryHandle || await readImageDirectoryHandle();
  if (!handle || handle.kind !== "directory") {
    if (!requestPermission) return null;
    handle = await chooseImageDirectory();
  }
  state.directoryHandle = handle;
  let permission = await handle.queryPermission({ mode: "readwrite" });
  if (permission !== "granted" && requestPermission) permission = await handle.requestPermission({ mode: "readwrite" });
  if (permission !== "granted") {
    if (!requestPermission) return null;
    throw new Error("Chrome cần cấp lại quyền cho thư mục ảnh đã lưu. Hãy xác nhận quyền truy cập để tiếp tục.");
  }
  return handle;
}

async function fileExists(directory, filename) {
  try { await directory.getFileHandle(filename); return true; }
  catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return false;
    throw error;
  }
}

async function availableTrashFilename(directory, preferredName) {
  if (!(await fileExists(directory, preferredName))) return preferredName;
  const dot = preferredName.lastIndexOf(".");
  const base = dot > 0 ? preferredName.slice(0, dot) : preferredName;
  const extension = dot > 0 ? preferredName.slice(dot) : "";
  for (let index = 1; index <= 10000; index += 1) {
    const candidate = `${base} (${index})${extension}`;
    if (!(await fileExists(directory, candidate))) return candidate;
  }
  throw new Error("Không tạo được tên file không trùng trong _trash.");
}

async function moveImageToTrash(sourceDirectory, trashDirectory, filename) {
  const sourceHandle = await sourceDirectory.getFileHandle(filename);
  const sourceFile = await sourceHandle.getFile();
  const targetName = await availableTrashFilename(trashDirectory, filename);
  const targetHandle = await trashDirectory.getFileHandle(targetName, { create: true });
  const writable = await targetHandle.createWritable();
  try { await writable.write(sourceFile); await writable.close(); }
  catch (error) {
    try { await writable.close(); } catch { /* giữ lỗi ghi file đầu tiên */ }
    await trashDirectory.removeEntry(targetName).catch(() => undefined);
    throw error;
  }
  if ((await targetHandle.getFile()).size !== sourceFile.size) {
    await trashDirectory.removeEntry(targetName).catch(() => undefined);
    throw new Error(`Không xác minh được bản sao ${filename}.`);
  }
  await sourceDirectory.removeEntry(filename);
}

async function archiveLocalImagesToTrash(rootHandle) {
  const names = [];
  for await (const entry of rootHandle.values()) {
    if (entry.kind === "file" && IMAGE_EXTENSION_PATTERN.test(entry.name.trim())) names.push(entry.name);
  }
  if (!names.length) return { moved: 0, failed: 0 };
  const trash = await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: true });
  let moved = 0;
  let failed = 0;
  for (const name of names) {
    try { await moveImageToTrash(rootHandle, trash, name); moved += 1; }
    catch { failed += 1; }
  }
  return { moved, failed };
}

function imageFileExtension(image) {
  const mime = String(image.type || "").split("/").at(-1)?.replace(/[^a-z0-9]/giu, "").toLowerCase();
  if (mime) return mime === "jpeg" ? "jpg" : mime;
  return String(image.name || "jpg").split(".").at(-1)?.replace(/[^a-z0-9]/giu, "").toLowerCase() || "jpg";
}

async function writeImageToDirectory(rootHandle, image, index) {
  const response = await fetch(resolveImageUrl(image.dataUrl), { credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  if (!blob.size || !blob.type.startsWith("image/")) throw new Error("Dữ liệu ảnh không hợp lệ.");
  const id = String(image.id || "").replace(/[^a-z0-9]/giu, "").slice(0, 8) || "image";
  const filename = `sanpham${String(index + 1).padStart(4, "0")}-${id}.${imageFileExtension(image)}`;
  const handle = await rootHandle.getFileHandle(filename, { create: true });
  const writable = await handle.createWritable();
  try { await writable.write(blob); await writable.close(); }
  catch (error) {
    try { await writable.close(); } catch { /* giữ lỗi ghi file đầu tiên */ }
    await rootHandle.removeEntry(filename).catch(() => undefined);
    throw error;
  }
  if ((await handle.getFile()).size !== blob.size) {
    await rootHandle.removeEntry(filename).catch(() => undefined);
    throw new Error(`Không xác minh được ảnh ${filename}.`);
  }
}

async function downloadProductImages(product, button) {
  const images = [...new Map((Array.isArray(product.images) ? product.images : []).filter((image) => image?.dataUrl).map((image) => [image.dataUrl, image])).values()];
  if (!images.length) { setActionStatus("Sản phẩm chưa có ảnh để tải.", "error"); return; }
  button.disabled = true;
  const label = button.textContent;
  button.textContent = "Đang tải...";
  try {
    // Picker and permission prompts are initiated from the user's click.
    const directoryPromise = getWritableImageDirectory({ requestPermission: true });
    const text = state.preferences.autoCopyShareMode === "comment"
      ? applyCopyPreferences(buildCommentContentText(product), `${product.description || ""}\n${product.realEstateComment || ""}`, false)
      : buildPostText(product);
    const copyPromise = text ? copyTextToClipboard(text).then(() => true).catch(() => false) : Promise.resolve(false);
    const origins = [...new Set(images.map((image) => {
      const url = resolveImageUrl(image.dataUrl);
      return /^https?:\/\//iu.test(url) ? `${new URL(url).origin}/*` : "";
    }).filter(Boolean))];
    const permissionPromise = origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(true);
    const rootHandle = await directoryPromise;
    if (!(await permissionPromise)) throw new Error("Chưa cấp quyền truy cập máy chủ lưu ảnh.");
    const archived = await archiveLocalImagesToTrash(rootHandle);
    if (archived.failed) throw new Error(`Đã chuyển ${archived.moved} ảnh cũ vào _trash; ${archived.failed} ảnh chưa chuyển được. Đã dừng tải để tránh trộn ảnh.`);
    const copied = await copyPromise;
    if (text && !copied) setActionStatus("Không thể copy nội dung; vẫn tiếp tục lưu ảnh.", "error");
    let saved = 0;
    const failures = [];
    for (let index = images.length - 1; index >= 0; index -= 1) {
      try { await writeImageToDirectory(rootHandle, images[index], index); saved += 1; }
      catch (error) { failures.push(error instanceof Error ? error.message : images[index].name || `Ảnh ${index + 1}`); }
    }
    setActionStatus(`${archived.moved} ảnh cũ → _trash · Lưu ${saved}/${images.length} ảnh vào ${rootHandle.name}${failures.length ? ` · lỗi ${failures.length}` : ""}.`, failures.length ? "error" : "success");
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể tải ảnh.", "error");
  } finally { button.disabled = false; button.textContent = label; }
}

function renderContactOptions() {
  const select = $("contact-select");
  select.replaceChildren();
  const options = state.settings.contactOptions || [];
  if (!options.length) {
    const option = createElement("option", "", "Chưa có liên hệ");
    option.value = "";
    select.append(option);
    select.disabled = true;
    state.selectedContactId = "";
    return;
  }
  options.forEach((item, index) => {
    const option = createElement("option", "", `Liên hệ ${index + 1} · ${item.text.trim().split(/\r?\n/u)[0].slice(0, 28)}`);
    option.value = item.id;
    select.append(option);
  });
  const selected = options.some((item) => item.id === state.selectedContactId) ? state.selectedContactId : options[0].id;
  state.selectedContactId = selected;
  state.preferences.selectedContactId = selected;
  select.value = selected;
  select.disabled = false;
}

async function persistProductPreferences() {
  state.preferences.isCopyNfkcEnabled = $("nfkc-toggle").checked;
  state.preferences.includeSocialTags = $("social-tags-toggle").checked;
  state.preferences.selectedContactId = $("contact-select").value;
  state.selectedContactId = state.preferences.selectedContactId;
  await chrome.storage.local.set({ localPageCompatiblePreferencesV2: { ...state.preferences } });
  setActionStatus("Đã lưu tùy chọn copy.", "success");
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
  return files.sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

function renderImageFileList(container, files, selectedNames) {
  container.replaceChildren();
  if (!files.length) { container.append(createElement("p", "empty", "Không có ảnh.")); return; }
  files.forEach((file) => {
    const row = createElement("label", "image-file-row");
    const checkbox = createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedNames.has(file.name);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedNames.add(file.name); else selectedNames.delete(file.name);
      updateImageManagerActions();
    });
    const image = createElement("img", "image-file-preview");
    image.src = file.url; image.alt = ""; image.loading = "lazy";
    row.append(checkbox, image, createElement("span", "image-file-name", file.name), createElement("span", "image-file-size", `${(file.size / 1024).toFixed(0)} KB`));
    container.append(row);
  });
}

function updateImageManagerActions() {
  $("move-images-to-trash").disabled = state.activeImageNames.size === 0;
  $("restore-images").disabled = state.trashImageNames.size === 0;
  $("delete-trash-images").disabled = state.trashImageNames.size === 0;
}

async function refreshImageManager() {
  const rootHandle = await getWritableImageDirectory();
  if (!rootHandle) throw new Error("Chưa liên kết hoặc chưa cấp quyền thư mục Ảnh máy.");
  clearImageManagerObjectUrls();
  state.activeImageNames.clear(); state.trashImageNames.clear();
  const active = await readImageDirectoryFiles(rootHandle);
  let trash = [];
  try { trash = await readImageDirectoryFiles(await rootHandle.getDirectoryHandle(IMAGE_TRASH_DIRECTORY)); }
  catch (error) { if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error; }
  active.forEach((file) => state.activeImageNames.add(file.name));
  trash.forEach((file) => state.trashImageNames.add(file.name));
  $("active-image-count").textContent = String(active.length);
  $("trash-image-count").textContent = String(trash.length);
  renderImageFileList($("active-image-files"), active, state.activeImageNames);
  renderImageFileList($("trash-image-files"), trash, state.trashImageNames);
  $("image-manager-status").textContent = `Thư mục: ${rootHandle.name} · ${active.length} ảnh hiện tại · ${trash.length} ảnh trong _trash.`;
  updateImageManagerActions();
}

async function moveSelectedImagesToTrash() {
  const root = await getWritableImageDirectory();
  if (!root || !state.activeImageNames.size) return;
  const trash = await root.getDirectoryHandle(IMAGE_TRASH_DIRECTORY, { create: true });
  let moved = 0;
  for (const name of [...state.activeImageNames]) { try { await moveImageToTrash(root, trash, name); moved += 1; } catch { /* retry remains available */ } }
  setActionStatus(`Đã chuyển ${moved} ảnh vào _trash.`, "success");
  await refreshImageManager();
}

async function restoreSelectedImages() {
  const root = await getWritableImageDirectory();
  if (!root || !state.trashImageNames.size) return;
  const trash = await root.getDirectoryHandle(IMAGE_TRASH_DIRECTORY);
  let restored = 0;
  for (const name of [...state.trashImageNames]) {
    try {
      const source = await trash.getFileHandle(name); const file = await source.getFile();
      const targetName = await availableTrashFilename(root, name); const target = await root.getFileHandle(targetName, { create: true });
      const writable = await target.createWritable(); await writable.write(file); await writable.close();
      if ((await target.getFile()).size === file.size) { await trash.removeEntry(name); restored += 1; }
    } catch { /* retry remains available */ }
  }
  setActionStatus(`Đã khôi phục ${restored} ảnh.`, "success");
  await refreshImageManager();
}

async function deleteSelectedTrashImages() {
  if (!state.trashImageNames.size || !window.confirm(`Xóa vĩnh viễn ${state.trashImageNames.size} ảnh đã chọn?`)) return;
  const root = await getWritableImageDirectory();
  if (!root) return;
  const trash = await root.getDirectoryHandle(IMAGE_TRASH_DIRECTORY);
  let deleted = 0;
  for (const name of [...state.trashImageNames]) { try { await trash.removeEntry(name); deleted += 1; } catch { /* retry remains available */ } }
  setActionStatus(`Đã xóa vĩnh viễn ${deleted} ảnh.`, "success");
  await refreshImageManager();
}

async function openImageManager() {
  try {
    const root = await getWritableImageDirectory({ requestPermission: true });
    const archived = await archiveLocalImagesToTrash(root);
    $("image-manager-dialog").showModal();
    await refreshImageManager();
    setActionStatus(`Đã gom ${archived.moved} ảnh vào _trash${archived.failed ? ` · ${archived.failed} ảnh lỗi` : ""}.`, archived.failed ? "error" : "success");
  } catch (error) { setActionStatus(error instanceof Error ? error.message : "Không thể mở Ảnh máy.", "error"); }
}

function createDragImageFilename(product, blob) {
  const productId = String(product._id || product.id || "product")
    .replace(/[^a-z0-9_-]/giu, "")
    .slice(-12) || "product";
  const mimeExtension = String(blob.type || "").split("/").at(-1)?.toLowerCase();
  const extension = mimeExtension === "jpeg" ? "jpg" : (mimeExtension || "png");
  return `7teck-${productId}.${extension}`;
}

function prepareImageForDrag(product, image) {
  if (!image?.dataUrl) return Promise.resolve(null);
  const imageUrl = resolveImageUrl(image.dataUrl);
  if (dragImageFileCache.has(imageUrl)) {
    return Promise.resolve(dragImageFileCache.get(imageUrl));
  }
  if (dragImageRequests.has(imageUrl)) return dragImageRequests.get(imageUrl);

  const request = fetch(imageUrl, { credentials: "omit", cache: "force-cache" })
    .then((response) => {
      if (!response.ok) throw new Error(`Không tải được ảnh kéo-thả (HTTP ${response.status}).`);
      return response.blob();
    })
    .then((blob) => {
      if (!blob.size || !blob.type.startsWith("image/")) {
        throw new Error("Ảnh kéo-thả không hợp lệ.");
      }
      const file = new File([blob], createDragImageFilename(product, blob), {
        type: blob.type,
        lastModified: Date.now()
      });
      dragImageFileCache.set(imageUrl, file);
      while (dragImageFileCache.size > MAX_DRAG_IMAGE_CACHE) {
        const oldestUrl = dragImageFileCache.keys().next().value;
        if (!oldestUrl) break;
        dragImageFileCache.delete(oldestUrl);
      }
      return file;
    })
    .catch(() => null)
    .finally(() => dragImageRequests.delete(imageUrl));

  dragImageRequests.set(imageUrl, request);
  return request;
}

function handleMainImageDragStart(event, product, image) {
  const imageUrl = resolveImageUrl(image?.dataUrl || "");
  const transfer = event.dataTransfer;
  if (!transfer || !imageUrl || !isServerImageUrl(imageUrl)) {
    event.preventDefault();
    return;
  }

  transfer.effectAllowed = "copy";
  transfer.setData("text/uri-list", imageUrl);
  transfer.setData("text/plain", imageUrl);
  transfer.setData(
    "text/html",
    `<img src="${escapeHtmlAttribute(imageUrl)}" alt="${escapeHtmlAttribute(product.name || "Ảnh sản phẩm")}">`
  );

  const cachedFile = dragImageFileCache.get(imageUrl);
  if (cachedFile) {
    try {
      transfer.items.add(cachedFile);
    } catch {
      // URL and HTML payloads remain available when the browser rejects file transfer.
    }
  }
  event.currentTarget.closest(".product-image-wrap")?.classList.add("is-dragging");
}

function buildCommentClipboardText(product) {
  const source = buildCommentContentText(product);
  return applyCopyPreferences(
    source,
    `${product.description || ""}\n${product.realEstateComment || ""}`,
    false
  ).trim();
}

function handleCommentDragStart(event, product) {
  const transfer = event.dataTransfer;
  const comment = buildCommentClipboardText(product);

  if (!transfer || !comment) {
    event.preventDefault();
    return;
  }

  transfer.effectAllowed = "copy";
  transfer.setData("text/plain", comment);
  transfer.setData("text/html", `<div>${escapeHtmlText(comment).replace(/\r?\n/gu, "<br>")}</div>`);
  event.currentTarget.classList.add("is-dragging");
}

function escapeHtmlText(value) {
  return String(value).replace(/[&<>"']/gu, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character] || character);
}

function escapeHtmlAttribute(value) {
  return escapeHtmlText(value).replace(/`/gu, "&#96;");
}

function showProductDetails(product) {
  const comment = buildCommentContentText(product);
  $("detail-comment").textContent = comment || "Sản phẩm chưa có nội dung Cmt.";
  $("detail-dialog").showModal();
}

async function blobToPng(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Không thể chuẩn bị ảnh để copy.");
    context.drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Không thể chuyển ảnh sang PNG."));
      }, "image/png");
    });
  } finally {
    bitmap.close();
  }
}

function isServerImageUrl(imageUrl) {
  try {
    const image = new URL(imageUrl);
    const apiOrigin = new URL(state.sourceOrigin).origin;
    return image.origin === apiOrigin &&
      image.pathname.startsWith("/api/local-products/images/");
  } catch {
    return false;
  }
}

function getServerImage(product) {
  const images = Array.isArray(product.images) ? product.images : [];
  const serverImage = images.find((image) =>
    image?.dataUrl && isServerImageUrl(resolveImageUrl(image.dataUrl))
  );
  if (serverImage) return serverImage;
  const mainImage = product.mainImage;
  return mainImage?.dataUrl && isServerImageUrl(resolveImageUrl(mainImage.dataUrl))
    ? mainImage
    : null;
}

async function copyServerImageToClipboard(imageUrl) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("Chrome chưa hỗ trợ ghi ảnh vào clipboard.");
  }
  if (!isServerImageUrl(imageUrl)) {
    throw new Error("Ảnh không thuộc kho Server Images của LocalPage.");
  }

  // Keep clipboard.write inside the original click activation.
  const pngBlobPromise = fetch(imageUrl, { credentials: "omit", cache: "force-cache" })
    .then((response) => {
      if (!response.ok) throw new Error(`Server Images trả về HTTP ${response.status}.`);
      return response.blob();
    })
    .then((blob) => {
      if (!blob.size || !blob.type.startsWith("image/")) {
        throw new Error("Server Images trả về dữ liệu ảnh không hợp lệ.");
      }
      return blobToPng(blob);
    });

  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": pngBlobPromise })
  ]);
}

function resolveImageUrl(imageUrl) {
  if (/^(?:https?:|data:|blob:)/iu.test(imageUrl)) return imageUrl;
  if (!state.sourceOrigin) return imageUrl;
  return new URL(imageUrl, state.sourceOrigin).toString();
}

async function handleCopyMainImage(product, button) {
  const serverImage = getServerImage(product);
  if (!serverImage?.dataUrl) {
    setActionStatus("Sản phẩm chưa có ảnh trong Server Images.", "error");
    return;
  }
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Đang copy";

  try {
    const imageUrl = resolveImageUrl(serverImage.dataUrl);
    await copyServerImageToClipboard(imageUrl);
    setActionStatus("Đã copy ảnh từ Server Images.", "success");
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể copy ảnh từ Server Images.", "error");
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

async function copyTextToClipboard(value) {
  try {
    await navigator.clipboard.writeText(value);
    return;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    document.body.append(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand("copy");
    textarea.remove();
    if (!copied) throw new Error("Không thể copy. Hãy kiểm tra quyền clipboard của Chrome.");
  }
}

async function handleCopyText(value, button, successMessage) {
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Đang copy";
  try {
    if (!value.trim()) throw new Error("Không có nội dung để copy.");
    await copyTextToClipboard(value);
    setActionStatus(successMessage, "success");
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể copy nội dung.", "error");
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

async function handleCopyComment(product, button) {
  await handleCopyText(buildCommentClipboardText(product), button, "Đã copy Cmt của sản phẩm.");
}

$("content-type-filter").addEventListener("change", () => {
  state.activeContentType = $("content-type-filter").value;
  window.parent.postMessage({ type: "7teck:content-type-change", contentType: state.activeContentType }, location.origin);
  state.activeCategory = "";
  searchInput.value = "";
  $("clear-search").classList.add("hidden");
  buildCategoryList();
  state.activeCategory = state.categories[0] || "";
  applySearch();
});

let searchDebounce = 0;
searchInput.addEventListener("input", () => {
  $("clear-search").classList.toggle("hidden", !searchInput.value);
  window.clearTimeout(searchDebounce);
  searchDebounce = window.setTimeout(applySearch, 100);
});

$("clear-search").addEventListener("click", () => {
  searchInput.value = "";
  $("clear-search").classList.add("hidden");
  applySearch();
  searchInput.focus();
});

$("refresh").addEventListener("click", () => void loadSnapshot());
$("load-more").addEventListener("click", () => {
  state.renderedCount += PAGE_SIZE;
  renderProducts();
});
$("close-detail").addEventListener("click", () => $("detail-dialog").close());
$("detail-dialog").addEventListener("click", (event) => {
  if (event.target === $("detail-dialog")) $("detail-dialog").close();
});

$("nfkc-toggle").addEventListener("change", () => void persistProductPreferences());
$("social-tags-toggle").addEventListener("change", () => void persistProductPreferences());
$("contact-select").addEventListener("change", () => void persistProductPreferences());
$("open-image-manager").addEventListener("click", () => void openImageManager());
$("close-image-manager").addEventListener("click", () => $("image-manager-dialog").close());
$("image-manager-dialog").addEventListener("close", clearImageManagerObjectUrls);
$("refresh-image-manager").addEventListener("click", () => void refreshImageManager().catch((error) => setActionStatus(error.message, "error")));
$("move-images-to-trash").addEventListener("click", () => void moveSelectedImagesToTrash());
$("restore-images").addEventListener("click", () => void restoreSelectedImages());
$("delete-trash-images").addEventListener("click", () => void deleteSelectedTrashImages());
window.addEventListener("message", (event) => {
  if (event.source !== window.parent || event.data?.type !== "7teck:refresh") return;
  void loadSnapshot();
});

void readImageDirectoryHandle().then((handle) => {
  state.directoryHandle = handle;
  if (handle) setActionStatus(`Đã khôi phục thư mục ảnh: ${handle.name}`, "success");
}).catch(() => undefined);
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes.localPageCompatiblePreferencesV2) return;
  const preferences = changes.localPageCompatiblePreferencesV2.newValue;
  state.preferences.autoCopyShareMode = preferences?.autoCopyShareMode === "comment" ? "comment" : "post";
});

window.SevenTeckApi.subscribeApiGuardEvents(handleApiGuardEvent);

// Escape closes the currently open modal in this frame, including dialogs added later.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const openDialogs = [...document.querySelectorAll("dialog[open]")];
  const activeDialog = openDialogs.at(-1);
  if (!activeDialog) return;
  event.preventDefault();
  event.stopPropagation();
  if (typeof activeDialog.close === "function") activeDialog.close();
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
