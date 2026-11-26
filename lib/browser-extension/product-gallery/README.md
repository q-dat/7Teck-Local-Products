# Local Product Gallery — Chrome Side Panel

**Version: 1.2.1**

A separate Chrome Side Panel for browsing representative images of eligible Local Technology products.

## Product eligibility

A product is included only when all conditions are met:

- `contentType === "technology"`.
- `isDone !== true`; every product with the boolean value `isDone: true` is excluded.
- The first item in `images` has a non-empty string `dataUrl`; products without a representative image are excluded.

The filter runs during page synchronization, in the extension service worker before storage, and again when the Side Panel loads its snapshot. Snapshots created by older filter revisions are invalidated instead of displayed, because an older extension version may already have normalized a DONE item to `isDone: false`. After upgrading, open LocalPage and press **Đồng bộ** once to create a fresh filtered snapshot.

## Interface

- Each product card shows the first image from its `images` array, then the product name and price below and outside the image preview.
- **Chi tiết** opens the complete Cmt text, including the currently selected contact from LocalPage.
- Products are grouped with a `Tất cả` tab and individual category tabs in LocalPage's configured order.
- **Copy ảnh** copies the representative image to the clipboard as PNG.
- **Cmt** copies the item's comment using Local's product comment formatting and the currently selected contact.
- Search is Vietnamese-diacritic-insensitive and covers name, description, comment, price and category. A non-empty search scans across all categories like LocalPage.
- Eligible products are ordered by configured category order, ascending numeric price, then product name.
- Results render in batches of 60 and images are lazy-loaded.

## Synchronization

1. Open the Local website after its data has loaded.
2. Open this Side Panel and press **Đồng bộ**.
3. Allow access to the Local website when Chrome asks.
4. The extension stores only eligible Technology products and their first representative image, plus fields used by search/Cmt, configured category order and the selected contact.
5. When Local remains open, the snapshot refreshes when the page regains focus/visibility and every 30 seconds.

The extension does not call the Local API and does not modify the source products.

## Image clipboard permission

When copying an image hosted on a domain that has not been granted yet, Chrome asks for permission to read images from that host. The extension converts the image to PNG before writing it to the clipboard.

## Installation

1. Unzip the package.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the extracted extension folder.
4. Click the extension icon to open the Side Panel.

Requires Chrome 114 or newer.
