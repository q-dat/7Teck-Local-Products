const tabs = [...document.querySelectorAll(".tab")];
const frames = {
  products: document.getElementById("products-frame"),
  posting: document.getElementById("posting-frame")
};
const settingsDialog = document.getElementById("settings-dialog");
const settingsForm = document.getElementById("settings-form");
const apiBaseInput = document.getElementById("api-base-url");
const settingsStatus = document.getElementById("settings-status");
let activeContentType = "technology";

function activateTab(name) {
  for (const tab of tabs) {
    const active = tab.dataset.page === name;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  for (const [key, frame] of Object.entries(frames)) {
    frame.classList.toggle("hidden", key !== name);
  }
}

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    const page = tab.dataset.page;
    if (page === "products" || page === "posting") activateTab(page);
  });
}

document.getElementById("open-settings").addEventListener("click", async () => {
  try {
    apiBaseInput.value = await window.SevenTeckApi.getApiBaseUrl();
    settingsStatus.textContent = "";
    settingsDialog.showModal();
  } catch (error) {
    settingsStatus.textContent = error instanceof Error ? error.message : "Không đọc được cấu hình API.";
    settingsStatus.dataset.type = "error";
    settingsDialog.showModal();
  }
});

document.getElementById("close-settings").addEventListener("click", () => settingsDialog.close());
settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const saveButton = document.getElementById("save-settings");
  saveButton.disabled = true;
  settingsStatus.textContent = "Đang kiểm tra quyền kết nối...";
  settingsStatus.dataset.type = "info";
  try {
    await window.SevenTeckApi.setApiBaseUrl(apiBaseInput.value);
    settingsStatus.textContent = "Đã lưu API. Hãy nhấn Đồng bộ trong Products hoặc Posting.";
    settingsStatus.dataset.type = "success";
    window.setTimeout(() => settingsDialog.close(), 850);
  } catch (error) {
    settingsStatus.textContent = error instanceof Error ? error.message : "Không thể lưu API.";
    settingsStatus.dataset.type = "error";
  } finally {
    saveButton.disabled = false;
  }
});

window.addEventListener("message", (event) => {
  if (event.source !== frames.products.contentWindow) return;

  if (event.data?.type === "7teck:content-type-change" && typeof event.data.contentType === "string") {
    activeContentType = event.data.contentType;
    frames.posting.contentWindow?.postMessage({
      type: "7teck:content-type-change",
      contentType: activeContentType
    }, location.origin);
    return;
  }

  if (event.data?.type !== "7teck:open-posting") return;
  if (typeof event.data.contentType === "string") activeContentType = event.data.contentType;
  activateTab("posting");
  frames.posting.contentWindow?.postMessage({
    type: "7teck:content-type-change",
    contentType: activeContentType
  }, location.origin);
  frames.posting.contentWindow?.postMessage({
    type: "7teck:select-category",
    category: event.data.category
  }, location.origin);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !settingsDialog.open) return;
  event.preventDefault();
  event.stopPropagation();
  settingsDialog.close();
}, true);
