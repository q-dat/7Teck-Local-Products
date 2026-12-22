import { apiError, jsonNoStore } from "@/lib/http";
import {
  ensureLegacyProductIdMigration,
  isMongoObjectIdString,
  serializeProductRecord,
  validateProductInput,
} from "@/lib/products";
import { runWithSyncChange } from "@/lib/sync";
import ProductModel from "@/models/Product";
import { Types } from "mongoose";
import { deleteServerImageFiles } from "@/lib/server-images";
import { invalidateServerImageCacheManifest } from "@/lib/server-image-cache";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const getMongoId = (value: string): Types.ObjectId | null =>
  isMongoObjectIdString(value) ? new Types.ObjectId(value) : null;

export async function PUT(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const mongoId = getMongoId(id);
    if (!mongoId) return apiError(new Error("_id sản phẩm không hợp lệ"), 400);
    await ensureLegacyProductIdMigration();
    const body = await request.json();
    const bodyId =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)._id
        : null;
    if (
      !isMongoObjectIdString(bodyId) ||
      bodyId.toLowerCase() !== mongoId.toHexString()
    ) {
      return apiError(new Error("_id sản phẩm không khớp"), 400);
    }
    const product = validateProductInput(body);

    const { value: previous, syncVersion } = await runWithSyncChange(
      {
        entity: "product",
        entityId: mongoId.toHexString(),
        operation: "upsert",
      },
      async (session) => {
        const previousProduct = await ProductModel.findById(mongoId)
          .session(session)
          .lean();

        if (!previousProduct) throw new Error("Không tìm thấy sản phẩm");

        await ProductModel.replaceOne(
          { _id: mongoId },
          {
            ...product,
            // Keep the legacy Cloudinary fields exactly as stored. They are
            // read-only compatibility data and are never part of this flow.
            images: previousProduct.images ?? [],
            internalImages: previousProduct.internalImages ?? [],
            posters: previousProduct.posters ?? [],
            serverImageSequence: Math.max(
              Number(previousProduct.serverImageSequence) || 0,
              (Array.isArray(product.serverImages)
                ? product.serverImages
                : []
              ).reduce((maximum, image) => {
                const match = image.id.match(
                  new RegExp(`^${mongoId.toHexString()}-(\\d+)\\.`),
                );
                return match ? Math.max(maximum, Number(match[1])) : maximum;
              }, 0),
            ),
            _id: mongoId,
          },
          {
            runValidators: true,
            session,
          },
        );

        return previousProduct;
      },
    );

    const previousServerImages: Array<{ id?: unknown; url?: unknown }> =
      Array.isArray(previous.serverImages)
        ? (previous.serverImages as Array<{ id?: unknown; url?: unknown }>)
        : [];
    const nextImageUrls = new Set(
      Array.isArray(product.serverImages)
        ? product.serverImages.map((image) => image.url)
        : [],
    );
    const removedServerImages = previousServerImages.filter(
      (image) =>
        typeof image.url === "string" && !nextImageUrls.has(image.url),
    );
    await Promise.all(
      removedServerImages.flatMap((image) => {
        const candidate =
          typeof image.id === "string"
            ? image.id
            : typeof image.url === "string"
              ? image.url.split("/").pop()?.split("?")[0] ?? ""
              : "";
        return candidate ? [invalidateServerImageCacheManifest(candidate)] : [];
      }),
    );
    await deleteServerImageFiles(
      removedServerImages,
      request.headers.get("x-local-image-directory"),
    );

    return jsonNoStore({
      ok: true,
      product: serializeProductRecord({ ...product, _id: mongoId }),
      syncVersion,
    });
  } catch (error) {
    return apiError(error, 400);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const { id } = await context.params;
    const mongoId = getMongoId(id);
    if (!mongoId) return apiError(new Error("_id sản phẩm không hợp lệ"), 400);
    await ensureLegacyProductIdMigration();
    const { value: product, syncVersion } = await runWithSyncChange(
      {
        entity: "product",
        entityId: mongoId.toHexString(),
        operation: "delete",
      },
      async (session) => {
        const deletedProduct = await ProductModel.findByIdAndDelete(mongoId, {
          session,
        }).lean();

        if (deletedProduct) return deletedProduct;
        throw new Error("Không tìm thấy sản phẩm");
      },
    );

    const deletedServerImages = Array.isArray(product.serverImages)
      ? product.serverImages
      : [];
    await Promise.all(
      deletedServerImages.flatMap((image) => {
        const candidate =
          typeof image.id === "string"
            ? image.id
            : typeof image.url === "string"
              ? image.url.split("/").pop()?.split("?")[0] ?? ""
              : "";
        return candidate ? [invalidateServerImageCacheManifest(candidate)] : [];
      }),
    );
    await deleteServerImageFiles(
      deletedServerImages,
      request.headers.get("x-local-image-directory"),
    );
    return jsonNoStore({ ok: true, syncVersion });
  } catch (error) {
    return apiError(error);
  }
}
