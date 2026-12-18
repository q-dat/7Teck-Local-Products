# Local Image Storage

The application stores original image files on the machine running the Next.js server. MongoDB stores only image metadata and stable asset identifiers.

## Storage location

- Next.js started from the repository root: `data/images/`.
- Packaged LocalPage Desktop: Electron's `app.getPath("userData")/images` directory.
- Optional override: set `LOCAL_IMAGE_STORAGE_DIR` to an absolute directory path.
- Optional upload limit: set `LOCAL_IMAGE_MAX_BYTES`; the default is 20 MiB.

The `data/images/` directory is excluded from Git.

## API

- `POST /api/local-products/media`: upload a multipart form field named `file`.
- `GET /api/local-products/media/:assetId`: stream the original image.
- `HEAD /api/local-products/media/:assetId`: check whether the image exists.
- Add `?w=64..1920` to request a cached WebP preview; omit it to receive the original file.
- `DELETE /api/local-products/media/:assetId`: delete an image only when no product references it.
- `DELETE /api/local-products/media`: batch-delete unreferenced assets using an `assetIds` array.

Supported formats are JPEG, PNG, WebP, GIF, and AVIF. The server checks file signatures and decodability, applies a 20 MiB default size limit and a 40-megapixel decode limit, stores originals under generated UUID names, and records the SHA-256 digest in the `media_assets` collection. Sharp-generated WebP previews are cached on disk and removed with their source asset.

## Product references

Product `images`, `internalImages`, and `posters` store `assetId` and a same-origin media URL. The URL is immutable because every replacement upload receives a new asset ID. Product updates remove references first; the server then deletes assets that are no longer used by any product.

The Chrome Extension resolves these URLs against the configured LocalPage API origin and uses the same image endpoint for preview, download, and clipboard operations.

## Cloudinary retirement

Cloudinary upload and delete routes, the Cloudinary service module, extension permissions, image-domain configuration, and package dependencies have been removed. Existing Cloudinary URLs are not fetched or used as a fallback. Records that still point to Cloudinary are omitted from the application image lists and appear empty until a local image is uploaded.

Existing Cloudinary files are not deleted or migrated automatically.
