const SNAPSHOT_STORAGE_KEY = "localPostingSnapshotV1";

async function configureSidePanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error("Local Posting Queue: không thể bật side panel", error);
  }
}

chrome.runtime.onInstalled.addListener(() => void configureSidePanel());
chrome.runtime.onStartup.addListener(() => void configureSidePanel());
void configureSidePanel();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "LOCAL_POSTING_SYNC" || !message.snapshot) return false;

  const senderOrigin = sender.url ? new URL(sender.url).origin : "";
  const snapshot = message.snapshot;

  if (!senderOrigin || snapshot.sourceOrigin !== senderOrigin) {
    sendResponse({ ok: false, error: "Nguồn đồng bộ không hợp lệ." });
    return false;
  }

  if (
    !snapshot.payload ||
    !Array.isArray(snapshot.payload.products) ||
    !snapshot.payload.settings
  ) {
    sendResponse({ ok: false, error: "Snapshot Local không đúng định dạng." });
    return false;
  }

  const sanitizedSnapshot = {
    ...snapshot,
    payload: {
      ...snapshot.payload,
      products: snapshot.payload.products.filter((product) =>
        product && typeof product === "object" && product.contentType === "technology"
      )
    },
    syncedAt: new Date().toISOString(),
    syncNonce: crypto.randomUUID()
  };

  chrome.storage.local.set(
    { [SNAPSHOT_STORAGE_KEY]: sanitizedSnapshot },
    () => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      sendResponse({ ok: true, syncedAt: new Date().toISOString() });
    }
  );

  return true;
});
