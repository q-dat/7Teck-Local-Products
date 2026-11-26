const SNAPSHOT_STORAGE_KEY = "localProductGallerySnapshotV1";
const SNAPSHOT_FILTER_REVISION = 3;

async function configureSidePanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error("Local Product Gallery: không thể bật side panel", error);
  }
}

chrome.runtime.onInstalled.addListener(() => void configureSidePanel());
chrome.runtime.onStartup.addListener(() => void configureSidePanel());
void configureSidePanel();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "PRODUCT_GALLERY_SYNC" || !message.snapshot) return false;

  let senderOrigin = "";
  try {
    senderOrigin = sender.url ? new URL(sender.url).origin : "";
  } catch {
    senderOrigin = "";
  }

  const snapshot = message.snapshot;
  if (snapshot.filterRevision !== SNAPSHOT_FILTER_REVISION) {
    sendResponse({ ok: false, error: "Bản đồng bộ cũ không được chấp nhận. Hãy tải lại trang Local và đồng bộ lại." });
    return false;
  }

  if (!senderOrigin || snapshot.sourceOrigin !== senderOrigin) {
    sendResponse({ ok: false, error: "Nguồn đồng bộ không hợp lệ." });
    return false;
  }

  if (!snapshot.payload || !Array.isArray(snapshot.payload.products)) {
    sendResponse({ ok: false, error: "Snapshot Local không đúng định dạng." });
    return false;
  }

  const products = snapshot.payload.products
    .filter((product) =>
      product &&
      typeof product === "object" &&
      typeof product.id === "string" &&
      typeof product.name === "string" &&
      product.contentType === "technology" &&
      product.isDone !== true &&
      product.mainImage &&
      typeof product.mainImage.dataUrl === "string" &&
      product.mainImage.dataUrl.trim().length > 0
    )
    .map((product) => ({
      id: product.id,
      name: product.name,
      description: typeof product.description === "string" ? product.description : "",
      price: typeof product.price === "number" && Number.isFinite(product.price) ? product.price : 0,
      priceText: typeof product.priceText === "string" ? product.priceText : "",
      category: typeof product.category === "string" ? product.category : "",
      isDone: false,
      contentType: "technology",
      realEstateComment: typeof product.realEstateComment === "string" ? product.realEstateComment : "",
      mainImage: {
        id: typeof product.mainImage.id === "string" ? product.mainImage.id : "",
        name: typeof product.mainImage.name === "string" ? product.mainImage.name : "",
        dataUrl: product.mainImage.dataUrl.trim(),
        type: typeof product.mainImage.type === "string" ? product.mainImage.type : ""
      }
    }));

  const sanitizedSnapshot = {
    filterRevision: SNAPSHOT_FILTER_REVISION,
    sourceOrigin: senderOrigin,
    syncedAt: new Date().toISOString(),
    payload: {
      products,
      settings: {
        commonDescription: typeof snapshot.payload.settings?.commonDescription === "string"
          ? snapshot.payload.settings.commonDescription
          : "",
        contactOptions: Array.isArray(snapshot.payload.settings?.contactOptions)
          ? snapshot.payload.settings.contactOptions
              .filter((item) => item && typeof item.id === "string" && typeof item.text === "string")
              .map((item) => ({ id: item.id, text: item.text }))
          : [],
        categoryOrder: Array.isArray(snapshot.payload.settings?.categoryOrder)
          ? snapshot.payload.settings.categoryOrder.filter((category) => typeof category === "string" && category.trim())
          : []
      }
    },
    devicePreferences: {
      selectedContactId: typeof snapshot.devicePreferences?.selectedContactId === "string"
        ? snapshot.devicePreferences.selectedContactId
        : ""
    }
  };

  chrome.storage.local.set({ [SNAPSHOT_STORAGE_KEY]: sanitizedSnapshot }, () => {
    if (chrome.runtime.lastError) {
      sendResponse({ ok: false, error: chrome.runtime.lastError.message });
      return;
    }
    sendResponse({ ok: true, productCount: products.length, syncedAt: sanitizedSnapshot.syncedAt });
  });

  return true;
});
