const SNAPSHOT_STORAGE_KEY = "localProductGallerySnapshotV1";
const SNAPSHOT_FILTER_REVISION = 3;
const CONTENT_TYPE_PROPERTY = new Set(["realEstate", "rental", "propertyRental"]);
const PAGE_SIZE = 60;

const state = {
  products: [],
  filteredProducts: [],
  categories: [],
  activeCategory: "all",
  settings: { commonDescription: "", contactOptions: [], categoryOrder: [] },
  selectedContactId: "",
  sourceOrigin: "",
  renderedCount: PAGE_SIZE,
  isSyncing: false,
  statusTimer: 0,
  emptyMessage: "Mở website Local và nhấn Đồng bộ để tải dữ liệu.",
};

const $ = (id) => document.getElementById(id);
const productGrid = $("product-grid");
const searchInput = $("search-input");

function setConnection(message) {
  $("connection").textContent = message;
}

function setActionStatus(message, type = "info") {
  const target = $("action-status");
  target.textContent = message;
  target.dataset.type = type;
  target.classList.add("visible");
  window.clearTimeout(state.statusTimer);
  state.statusTimer = window.setTimeout(() => target.classList.remove("visible"), 2600);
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
    product.category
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

function isEligibleProduct(item) {
  return Boolean(
    item &&
    typeof item === "object" &&
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    item.contentType === "technology" &&
    item.isDone !== true &&
    item.mainImage &&
    typeof item.mainImage.dataUrl === "string" &&
    item.mainImage.dataUrl.trim().length > 0
  );
}

function prepareSnapshot(snapshot) {
  state.emptyMessage = "Mở website Local và nhấn Đồng bộ để tải dữ liệu.";
  const payload = snapshot?.payload;
  if (!payload || !Array.isArray(payload.products)) {
    throw new Error("Snapshot Product Gallery không hợp lệ.");
  }

  state.products = payload.products
    .filter(isEligibleProduct)
    .map((product) => ({
      ...product,
      mainImage: {
        ...product.mainImage,
        dataUrl: product.mainImage.dataUrl.trim()
      },
      price: typeof product.price === "number" && Number.isFinite(product.price) ? product.price : 0,
      priceText: typeof product.priceText === "string" ? product.priceText : "",
      description: typeof product.description === "string" ? product.description : "",
      realEstateComment: typeof product.realEstateComment === "string" ? product.realEstateComment : "",
      category: normalizeCategoryName(product.category),
      isDone: false,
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
  state.selectedContactId = typeof snapshot.devicePreferences?.selectedContactId === "string"
    ? snapshot.devicePreferences.selectedContactId
    : "";
  state.sourceOrigin = typeof snapshot.sourceOrigin === "string" ? snapshot.sourceOrigin : "";
  buildCategoryList();

  const syncedAt = snapshot.syncedAt ? new Date(snapshot.syncedAt) : null;
  const syncedLabel = syncedAt && !Number.isNaN(syncedAt.getTime())
    ? ` · ${syncedAt.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}`
    : "";
  setConnection(`${state.products.length} sản phẩm${syncedLabel}`);
  applySearch();
}

function buildCategoryList() {
  const discovered = new Map();
  state.products.forEach((product) => {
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
  if (state.activeCategory !== "all" && !orderedKeys.has(normalizeCategoryKey(state.activeCategory))) {
    state.activeCategory = "all";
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
  try {
    const result = await chrome.storage.local.get(SNAPSHOT_STORAGE_KEY);
    const snapshot = result[SNAPSHOT_STORAGE_KEY];
    if (!snapshot) {
      state.products = [];
      state.categories = [];
      state.activeCategory = "all";
      renderCategoryTabs();
      applySearch();
      setConnection("Chưa có dữ liệu");
      state.emptyMessage = "Mở website Local và nhấn Đồng bộ để tải dữ liệu.";
      $("empty-state").textContent = state.emptyMessage;
      return;
    }

    if (snapshot.filterRevision !== SNAPSHOT_FILTER_REVISION) {
      await chrome.storage.local.remove(SNAPSHOT_STORAGE_KEY);
      state.products = [];
      state.filteredProducts = [];
      state.categories = [];
      state.activeCategory = "all";
      state.settings = { commonDescription: "", contactOptions: [], categoryOrder: [] };
      state.selectedContactId = "";
      state.sourceOrigin = "";
      state.emptyMessage = "Dữ liệu cũ đã được xóa vì chưa xác minh bộ lọc DONE. Mở LocalPage rồi nhấn Đồng bộ để tải lại.";
      setConnection("Cần đồng bộ lại");
      renderCategoryTabs();
      applySearch();
      return;
    }

    if (snapshot.payload && Array.isArray(snapshot.payload.products)) {
      const eligibleProducts = snapshot.payload.products.filter(isEligibleProduct);
      if (eligibleProducts.length !== snapshot.payload.products.length) {
        const sanitizedSnapshot = {
          ...snapshot,
          payload: { ...snapshot.payload, products: eligibleProducts }
        };
        await chrome.storage.local.set({ [SNAPSHOT_STORAGE_KEY]: sanitizedSnapshot });
        prepareSnapshot(sanitizedSnapshot);
        return;
      }
    }

    prepareSnapshot(snapshot);
  } catch (error) {
    setConnection("Không đọc được dữ liệu");
    setActionStatus(error instanceof Error ? error.message : "Lỗi dữ liệu", "error");
  }
}

function applySearch() {
  const query = compactSearchText(searchInput.value);
  const activeCategoryKey = normalizeCategoryKey(state.activeCategory);
  const matchedProducts = state.products.filter((product) => {
    const matchesCategory =
      query.length > 0 ||
      state.activeCategory === "all" ||
      normalizeCategoryKey(product.category) === activeCategoryKey;
    const matchesKeyword =
      !query || product.searchIndex.some((field) => field.includes(query));
    return matchesCategory && matchesKeyword;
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
}

function renderCategoryTabs() {
  const container = $("category-tabs");
  container.replaceChildren();
  const fragment = document.createDocumentFragment();
  const tabs = ["all", ...state.categories];

  tabs.forEach((category) => {
    const isAll = category === "all";
    const button = createElement(
      "button",
      "category-tab",
      isAll ? "Tất cả" : category
    );
    button.type = "button";
    button.setAttribute(
      "aria-pressed",
      String(isAll ? state.activeCategory === "all" : normalizeCategoryKey(state.activeCategory) === normalizeCategoryKey(category))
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

  const actions = createElement("div", "product-actions");
  const detailButton = createElement("button", "product-action", "Chi tiết");
  detailButton.type = "button";
  detailButton.title = "Xem nội dung Cmt hoàn chỉnh kèm liên hệ";
  detailButton.addEventListener("click", () => showProductDetails(product));

  const imageButton = createElement("button", "product-action copy-image", "Copy ảnh");
  imageButton.type = "button";
  imageButton.disabled = !product.mainImage?.dataUrl;
  imageButton.title = "Copy ảnh đại diện vào clipboard";
  imageButton.addEventListener("click", () => {
    void handleCopyMainImage(product, imageButton);
  });

  const commentButton = createElement("button", "product-action copy-comment", "Cmt");
  commentButton.type = "button";
  commentButton.title = "Copy comment của sản phẩm";
  commentButton.addEventListener("click", () => {
    void handleCopyComment(product, commentButton);
  });

  actions.append(detailButton, imageButton, commentButton);
  card.append(imageWrap, info, actions);
  return card;
}

function renderProducts() {
  productGrid.replaceChildren();
  const productsToRender = state.filteredProducts.slice(0, state.renderedCount);
  const fragment = document.createDocumentFragment();

  productsToRender.forEach((product) => fragment.append(createProductCard(product)));
  productGrid.append(fragment);

  const activeLabel = searchInput.value.trim()
    ? "Tìm trên tất cả danh mục"
    : state.activeCategory === "all"
      ? "Tất cả danh mục"
      : state.activeCategory;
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

function showProductDetails(product) {
  const comment = buildCommentContentText(product);
  $("detail-comment").textContent = comment || "Sản phẩm chưa có nội dung Cmt.";
  $("detail-dialog").showModal();
}

async function copyImageBlobToClipboard(blob) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("Chrome hiện tại chưa hỗ trợ copy ảnh vào clipboard.");
  }

  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) throw new Error("Không thể chuẩn bị ảnh để copy.");
    context.drawImage(bitmap, 0, 0);

    const pngBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Không thể chuyển ảnh sang PNG."));
      }, "image/png");
    });

    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": pngBlob })
    ]);
  } finally {
    bitmap.close();
  }
}

function resolveImageUrl(imageUrl) {
  if (/^(?:https?:|data:|blob:)/iu.test(imageUrl)) return imageUrl;
  if (!state.sourceOrigin) return imageUrl;
  return new URL(imageUrl, state.sourceOrigin).toString();
}

async function ensureImageHostPermission(imageUrl) {
  if (!/^https?:\/\//iu.test(imageUrl)) return;
  const parsed = new URL(imageUrl);
  const originPattern = `${parsed.protocol}//${parsed.hostname}/*`;
  // Request synchronously from the click path so Chrome recognizes the user gesture.
  const granted = await chrome.permissions.request({ origins: [originPattern] });
  if (!granted) throw new Error("Chưa cấp quyền đọc ảnh từ máy chủ lưu ảnh.");
}

async function handleCopyMainImage(product, button) {
  if (!product.mainImage?.dataUrl) return;
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Đang copy";

  try {
    const imageUrl = resolveImageUrl(product.mainImage.dataUrl);
    await ensureImageHostPermission(imageUrl);
    const response = await fetch(imageUrl, { credentials: "omit", cache: "force-cache" });
    if (!response.ok) throw new Error(`Không tải được ảnh (${response.status}).`);
    const blob = await response.blob();
    if (!blob.size || (blob.type && !blob.type.startsWith("image/"))) {
      throw new Error("Dữ liệu ảnh không hợp lệ.");
    }
    await copyImageBlobToClipboard(blob);
    setActionStatus("Đã copy ảnh đại diện.", "success");
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể copy ảnh.", "error");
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

async function handleCopyComment(product, button) {
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = "Đang copy";

  try {
    const comment = buildCommentContentText(product);
    if (!comment.trim()) throw new Error("Sản phẩm chưa có nội dung Cmt.");
    await copyTextToClipboard(comment);
    setActionStatus("Đã copy Cmt của sản phẩm.", "success");
  } catch (error) {
    setActionStatus(error instanceof Error ? error.message : "Không thể copy Cmt.", "error");
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

async function forceSyncCurrentWebsite() {
  if (state.isSyncing) return;
  state.isSyncing = true;
  $("refresh").disabled = true;
  setConnection("Đang đồng bộ...");

  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || !tab.url || !/^https?:\/\//iu.test(tab.url)) {
      throw new Error("Hãy mở website Local trên tab hiện tại rồi đồng bộ lại.");
    }

    const parsedUrl = new URL(tab.url);
    const hostPattern = `${parsedUrl.protocol}//${parsedUrl.hostname}/*`;
    const granted = await chrome.permissions.request({ origins: [hostPattern] });
    if (!granted) throw new Error("Chưa cấp quyền truy cập website Local.");

    const scriptId = `local-product-gallery-${btoa(parsedUrl.origin).replace(/[^a-z0-9]/giu, "").slice(0, 24)}`;
    const registration = {
      id: scriptId,
      matches: [hostPattern],
      js: ["sync.js"],
      runAt: "document_idle",
      persistAcrossSessions: true
    };
    const scripts = await chrome.scripting.getRegisteredContentScripts();
    if (scripts.some((script) => script.id === scriptId)) {
      await chrome.scripting.updateContentScripts([registration]);
    } else {
      await chrome.scripting.registerContentScripts([registration]);
    }

    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["sync.js"] });
    const response = await chrome.tabs.sendMessage(tab.id, { type: "PRODUCT_GALLERY_FORCE_SYNC_V3" });
    if (!response?.ok) throw new Error(response?.error || "Đồng bộ Local thất bại.");

    await loadSnapshot();
    setActionStatus(`Đã đồng bộ ${response.productCount} sản phẩm.`, "success");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể đồng bộ Local.";
    setConnection("Đồng bộ thất bại");
    setActionStatus(message, "error");
  } finally {
    state.isSyncing = false;
    $("refresh").disabled = false;
  }
}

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

$("refresh").addEventListener("click", () => void forceSyncCurrentWebsite());
$("load-more").addEventListener("click", () => {
  state.renderedCount += PAGE_SIZE;
  renderProducts();
});
$("close-detail").addEventListener("click", () => $("detail-dialog").close());
$("detail-dialog").addEventListener("click", (event) => {
  if (event.target === $("detail-dialog")) $("detail-dialog").close();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[SNAPSHOT_STORAGE_KEY]?.newValue) {
    void loadSnapshot();
  }
});

void loadSnapshot();
