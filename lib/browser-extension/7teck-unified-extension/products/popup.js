const SNAPSHOT_FILTER_REVISION = 3;
const CONTENT_TYPE_PROPERTY = new Set(["realEstate", "rental", "propertyRental"]);
const PAGE_SIZE = 60;
const CONTENT_TYPE_ORDER = ["technology", "realEstate", "rental", "propertyRental"];

const state = {
  products: [],
  filteredProducts: [],
  categories: [],
  activeCategory: "",
  activeContentType: "technology",
  settings: { commonDescription: "", contactOptions: [], categoryOrder: [] },
  selectedContactId: "",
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

function applyCopyPreferences(value, socialTagSource = value) {
  let output = removeSocialTags(value);
  if (state.preferences.includeSocialTags) {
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
    autoCopyShareMode: "post",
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
    .filter((product) => product && typeof product._id === "string" && product.isDone !== true && ["technology", "realEstate", "rental", "propertyRental"].includes(product.contentType))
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
  state.sourceOrigin = typeof snapshot.sourceOrigin === "string" ? snapshot.sourceOrigin : "";

  // Select the first content type that actually contains products.
  state.activeContentType = CONTENT_TYPE_ORDER.find((type) =>
    state.products.some((product) => product.contentType === type)
  ) || CONTENT_TYPE_ORDER[0];
  $("content-type-filter").value = state.activeContentType;
  buildCategoryList();
  state.activeCategory = state.categories[0] || "";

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

async function loadSnapshot() {
  if (state.isSyncing) return;
  state.isSyncing = true;
  $("refresh").disabled = true;
  setConnection("Đang tải từ API 7Teck...");
  try {
    const snapshot = await window.SevenTeckApi.fetchSnapshot();
    prepareSnapshot(snapshot);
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
    image.src = resolveImageUrl(product.mainImage.dataUrl);
    image.alt = "Ảnh đại diện sản phẩm";
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      image.remove();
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
  const postButton = createElement("button", "product-action post-action", "Soạn");
  postButton.type = "button";
  postButton.title = "Mở danh mục này trong Posting";
  postButton.addEventListener("click", () => {
    window.parent.postMessage({ type: "7teck:open-posting", category: product.category }, location.origin);
  });
  const postCopyButton = createElement("button", "product-action", "Copy Post");
  postCopyButton.type = "button";
  postCopyButton.addEventListener("click", () => {
    void handleCopyText(buildPostText(product), postCopyButton, "Đã copy Post của sản phẩm.");
  });
  const downloadButton = createElement("button", "product-action download-action", "Tải ảnh");
  downloadButton.type = "button";
  downloadButton.disabled = product.images.length === 0;
  downloadButton.title = "Chuyển ảnh cũ trong Ảnh máy vào _trash, sau đó tải toàn bộ ảnh của sản phẩm";
  downloadButton.addEventListener("click", () => void downloadProductImages(product, downloadButton));
  const detailButton = createElement("button", "product-action", "Chi tiết");
  detailButton.type = "button";
  detailButton.title = "Xem nội dung Cmt hoàn chỉnh kèm liên hệ";
  detailButton.addEventListener("click", () => showProductDetails(product));

  const imageButton = createElement("button", "product-action copy-image", "Copy ảnh");
  imageButton.type = "button";
  imageButton.disabled = !getCloudinaryImage(product);
  imageButton.title = "Copy ảnh trực tiếp từ Cloudinary";
  imageButton.addEventListener("click", () => {
    void handleCopyMainImage(product, imageButton);
  });

  const commentButton = createElement("button", "product-action copy-comment", "Cmt");
  commentButton.type = "button";
  commentButton.title = "Copy comment của sản phẩm";
  commentButton.addEventListener("click", () => {
    void handleCopyComment(product, commentButton);
  });

  actions.append(postButton, postCopyButton, downloadButton, detailButton, imageButton, commentButton);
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

function requestImageDownload(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false }, (downloadId) => {
      if (chrome.runtime.lastError || downloadId === undefined) reject(new Error(chrome.runtime.lastError?.message || "Chrome không thể tải ảnh."));
      else resolve(downloadId);
    });
  });
}

const DIRECTORY_DATABASE = "local-posting-extension-files";
const DIRECTORY_STORE = "handles";
const DIRECTORY_HANDLE_KEY = "image-directory";
const IMAGE_TRASH_DIRECTORY = "_trash";
const IMAGE_EXTENSION_PATTERN = /\.(?:jpe?g|png|webp|heic|heif)$/iu;

function openImageDirectoryDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DIRECTORY_DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DIRECTORY_STORE)) {
        request.result.createObjectStore(DIRECTORY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Không mở được kho thư mục ảnh máy."));
  });
}

async function readImageDirectoryHandle() {
  const database = await openImageDirectoryDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(DIRECTORY_STORE, "readonly");
      const request = transaction.objectStore(DIRECTORY_STORE).get(DIRECTORY_HANDLE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Không đọc được thư mục ảnh máy đã liên kết."));
    });
  } finally {
    database.close();
  }
}

async function getWritableImageDirectory() {
  const handle = await readImageDirectoryHandle();
  if (!handle || handle.kind !== "directory") return null;

  const permission = await handle.queryPermission({ mode: "readwrite" });
  if (permission !== "granted") return null;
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
  try {
    await writable.write(sourceFile);
    await writable.close();
  } catch (error) {
    try { await writable.close(); } catch { /* preserve initial write error */ }
    await trashDirectory.removeEntry(targetName).catch(() => undefined);
    throw error;
  }
  const copiedFile = await targetHandle.getFile();
  if (copiedFile.size !== sourceFile.size) {
    await trashDirectory.removeEntry(targetName).catch(() => undefined);
    throw new Error(`Không xác minh được bản sao ${filename}.`);
  }
  await sourceDirectory.removeEntry(filename);
}

async function archiveLocalImagesToTrash() {
  try {
    const rootHandle = await getWritableImageDirectory();
    if (!rootHandle) return { moved: 0, failed: 0, skipped: true };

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
  } catch {
    return { moved: 0, failed: 1, skipped: false };
  }
}

async function downloadProductImages(product, button) {
  const images = Array.isArray(product.images) ? product.images : [];
  const uniqueImages = [...new Map(
    images.filter((image) => image?.dataUrl).map((image) => [image.dataUrl, image])
  ).values()];
  if (!uniqueImages.length) {
    setActionStatus("Sản phẩm chưa có ảnh để tải.", "error");
    return;
  }

  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Đang tải...";
  const failed = [];
  let downloaded = 0;
  const copyText = buildPostText(product);
  const copyPromise = copyText
    ? copyTextToClipboard(copyText).then(() => true).catch(() => false)
    : Promise.resolve(false);

  try {
    const origins = [...new Set(uniqueImages.map((image) => {
      const url = resolveImageUrl(image.dataUrl);
      return /^https?:\/\//iu.test(url) ? `${new URL(url).origin}/*` : "";
    }).filter(Boolean))];
    // Request optional host permission directly from the click gesture before asynchronous file work.
    const permissionPromise = origins.length
      ? chrome.permissions.request({ origins })
      : Promise.resolve(true);

    const archiveResult = await archiveLocalImagesToTrash();
    if (archiveResult.failed > 0) {
      setActionStatus(`Đã chuyển ${archiveResult.moved} ảnh vào _trash; ${archiveResult.failed} ảnh chưa chuyển được.`, "error");
    } else if (archiveResult.skipped) {
      setActionStatus("Chưa liên kết hoặc chưa cấp quyền thư mục Ảnh máy; vẫn tiếp tục tải ảnh.", "error");
    }

    const granted = await permissionPromise;
    if (!granted) throw new Error("Chưa cấp quyền tải ảnh từ máy chủ lưu ảnh.");

    const copied = await copyPromise;
    if (copyText && !copied) setActionStatus("Không thể copy nội dung; tiếp tục tải ảnh.", "error");

    for (let index = uniqueImages.length - 1; index >= 0; index -= 1) {
      const image = uniqueImages[index];
      const url = resolveImageUrl(image.dataUrl);
      if (!/^https?:\/\//iu.test(url)) {
        failed.push(image.name);
        continue;
      }
      try {
        await requestImageDownload(
          url,
          `7teck/sanpham${String(index + 1).padStart(4, "0")}-${String(image.id).replace(/[^a-z0-9]/giu, "").slice(0, 8) || "image"}.${imageFileExtension(image)}`
        );
        downloaded += 1;
      } catch {
        failed.push(image.name);
      }
      if (index > 0) await new Promise((resolve) => window.setTimeout(resolve, 300));
    }
    setActionStatus(
      `${archiveResult.skipped ? "Không chuyển được ảnh máy vào _trash" : `Đã chuyển ${archiveResult.moved} ảnh cũ vào _trash`} · Tải ${downloaded}/${uniqueImages.length} ảnh${failed.length ? ` · lỗi ${failed.length}` : ""}.`,
      failed.length || archiveResult.failed > 0 || archiveResult.skipped ? "error" : "success"
    );
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể tải ảnh.", "error");
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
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

function isCloudinaryUrl(imageUrl) {
  try {
    const hostname = new URL(imageUrl).hostname.toLowerCase();
    return hostname === "res.cloudinary.com" || hostname.endsWith(".cloudinary.com");
  } catch {
    return false;
  }
}

function getCloudinaryImage(product) {
  const images = Array.isArray(product.images) ? product.images : [];
  const cloudinaryImage = images.find((image) =>
    image?.dataUrl && isCloudinaryUrl(resolveImageUrl(image.dataUrl))
  );
  if (cloudinaryImage) return cloudinaryImage;
  const mainImage = product.mainImage;
  return mainImage?.dataUrl && isCloudinaryUrl(resolveImageUrl(mainImage.dataUrl))
    ? mainImage
    : null;
}

async function copyCloudinaryImageToClipboard(imageUrl) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("Chrome chưa hỗ trợ ghi ảnh vào clipboard.");
  }
  if (!isCloudinaryUrl(imageUrl)) {
    throw new Error("Ảnh này không có URL Cloudinary công khai để copy trực tiếp.");
  }

  // Start the Cloudinary request immediately and pass its Promise to ClipboardItem.
  // This calls clipboard.write inside the original click activation, avoiding gesture expiry.
  const pngBlobPromise = fetch(imageUrl, { credentials: "omit", cache: "force-cache" })
    .then((response) => {
      if (!response.ok) throw new Error(`Cloudinary trả về HTTP ${response.status}.`);
      return response.blob();
    })
    .then((blob) => {
      if (!blob.size || !blob.type.startsWith("image/")) {
        throw new Error("Cloudinary trả về dữ liệu ảnh không hợp lệ.");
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
  const cloudinaryImage = getCloudinaryImage(product);
  if (!cloudinaryImage?.dataUrl) {
    setActionStatus("Sản phẩm chưa có URL ảnh Cloudinary công khai.", "error");
    return;
  }
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Đang copy";

  try {
    const imageUrl = resolveImageUrl(cloudinaryImage.dataUrl);
    await copyCloudinaryImageToClipboard(imageUrl);
    setActionStatus("Đã copy ảnh Cloudinary.", "success");
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể copy ảnh Cloudinary.", "error");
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
  const source = buildCommentContentText(product);
  const comment = applyCopyPreferences(source, `${product.description || ""}\n${product.realEstateComment || ""}`);
  await handleCopyText(comment, button, "Đã copy Cmt của sản phẩm.");
}

$("content-type-filter").addEventListener("change", () => {
  state.activeContentType = $("content-type-filter").value;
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

async function persistCopyPreferences() {
  state.preferences.isCopyNfkcEnabled = $("nfkc-toggle").checked;
  state.preferences.includeSocialTags = $("social-tags-toggle").checked;
  await chrome.storage.local.set({ localPageCompatiblePreferencesV2: state.preferences });
  setActionStatus("Đã lưu tùy chọn copy.", "success");
}

$("nfkc-toggle").addEventListener("change", () => void persistCopyPreferences());
$("social-tags-toggle").addEventListener("change", () => void persistCopyPreferences());
window.addEventListener("message", (event) => {
  if (event.source !== window.parent || event.data?.type !== "7teck:refresh") return;
  void loadSnapshot();
});

void loadSnapshot();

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
