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
import { deleteServerImageOriginalFile } from "@/lib/server-images";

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
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return apiError(new Error("Dữ liệu cập nhật không hợp lệ"), 400);
    }
    const mutation = body as Record<string, unknown>;
    const rawDeleteIds = mutation.deleteServerImageIds ?? [];
    if (
      !Array.isArray(rawDeleteIds) ||
      rawDeleteIds.some(
        (imageId) =>
          typeof imageId !== "string" ||
          !/^[a-f0-9]{24}-\d+\.(?:jpg|jpeg|png|webp|gif|avif)$/i.test(imageId),
      )
    ) {
      return apiError(new Error("Danh sách ID ảnh cần xóa không hợp lệ"), 400);
    }
    const deleteServerImageIds = Array.from(new Set(rawDeleteIds as string[]));
    const productPayload = { ...mutation };
    delete productPayload.deleteServerImageIds;
    const product = validateProductInput(productPayload);

    const { value: mutationResult, syncVersion } = await runWithSyncChange(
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

        const previousServerImages = Array.isArray(previousProduct.serverImages)
          ? previousProduct.serverImages
          : [];
        const requestedDeleteIds = new Set(deleteServerImageIds);
        const deletedServerImages = previousServerImages.filter(
          (image) =>
            requestedDeleteIds.has(image.id) &&
            (image.field === "images" || image.field === "internalImages"),
        );
        const deletedServerImageIds = Array.from(
          new Set([
            ...(Array.isArray(previousProduct.deletedServerImageIds)
              ? previousProduct.deletedServerImageIds
              : []),
            ...deletedServerImages.map((image) => image.id),
          ]),
        );
        const tombstoneSet = new Set(deletedServerImageIds);
        const mergedServerImages = new Map(
          previousServerImages
            .filter((image) => !tombstoneSet.has(image.id))
            .map((image) => [image.id, image] as const),
        );
        for (const image of product.serverImages) {
          if (!tombstoneSet.has(image.id)) {
            mergedServerImages.set(image.id, image);
          }
        }
        // Respect the client's explicit album order for known images. Any
        // existing records omitted from the payload are retained afterward, so
        // an incomplete request can never be interpreted as image deletion.
        const orderedServerImages = product.serverImages.flatMap((image) => {
          const retainedImage = mergedServerImages.get(image.id);
          if (!retainedImage) return [];
          mergedServerImages.delete(image.id);
          return [retainedImage];
        });
        const retainedServerImages = [
          ...orderedServerImages,
          ...mergedServerImages.values(),
        ];

        await ProductModel.replaceOne(
          { _id: mongoId },
          {
            ...product,
            // Keep legacy Cloudinary data unchanged and never infer image deletion
            // from an incomplete client payload.
            images: previousProduct.images ?? [],
            internalImages: previousProduct.internalImages ?? [],
            posters: previousProduct.posters ?? [],
            serverImages: retainedServerImages,
            deletedServerImageIds,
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

        return {
          product: {
            ...previousProduct,
            serverImages: retainedServerImages,
            deletedServerImageIds,
          },
          deletedServerImages,
        };
      },
    );

    const fileDeletionResults = await Promise.allSettled(
      mutationResult.deletedServerImages.map((image) =>
        deleteServerImageOriginalFile(
          image.id,
          request.headers.get("x-local-image-directory"),
        ),
      ),
    );
    const fileDeletionFailures = fileDeletionResults.flatMap((result, index) =>
      result.status === "rejected"
        ? [mutationResult.deletedServerImages[index]?.id ?? "unknown"]
        : [],
    );

    return jsonNoStore({
      ok: true,
      product: serializeProductRecord({
        ...product,
        serverImages: mutationResult.product.serverImages,
        deletedServerImageIds:
          mutationResult.product.deletedServerImageIds ?? [],
        _id: mongoId,
      }),
      fileDeletionFailures,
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
    await Promise.allSettled(
      deletedServerImages.map((image) =>
        deleteServerImageOriginalFile(
          image.id,
          request.headers.get("x-local-image-directory"),
        ),
      ),
    );
    return jsonNoStore({ ok: true, syncVersion });
  } catch (error) {
    return apiError(error);
  }
}
