import { apiError, jsonNoStore } from "@/lib/http";
import {
  ensureLegacyProductIdMigration,
  isMongoObjectIdString,
  serializeProductRecord,
  validateProductInput,
} from "@/lib/products";
import { runWithSyncChange } from "@/lib/sync";
import AppStateModel from "@/models/AppState";
import ProductModel from "@/models/Product";
import { Types } from "mongoose";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const legacyIdMap = await ensureLegacyProductIdMigration();
    const products = await ProductModel.find({}).sort({ updatedAt: -1 }).lean();
    return jsonNoStore({
      ok: true,
      products: products.map(serializeProductRecord),
      legacyIdMap,
    });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const product = validateProductInput(await request.json());
    await ensureLegacyProductIdMigration();

    const mongoId = new Types.ObjectId();
    const { value: createdProduct, syncVersion } = await runWithSyncChange(
      {
        entity: "product",
        entityId: mongoId.toHexString(),
        operation: "upsert",
      },
      async (session) => {
        const document = new ProductModel({
          ...product,
          images: [],
          internalImages: [],
          posters: [],
          _id: mongoId,
        });
        await document.save({ session });
        return document.toObject();
      },
    );

    return jsonNoStore({
      ok: true,
      product: serializeProductRecord(createdProduct),
      syncVersion,
    });
  } catch (error) {
    return apiError(error, 400);
  }
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      products?: unknown;
    };
    if (!Array.isArray(body.products)) {
      return apiError(new Error("Dữ liệu import thiếu products"), 400);
    }

    const rawProducts = body.products as unknown[];
    const products = rawProducts.map((value) => {
      if (!value || typeof value !== "object") {
        throw new Error("Sản phẩm import không hợp lệ");
      }

      const record = value as Record<string, unknown>;
      const suppliedId = record._id;
      if (suppliedId !== undefined && !isMongoObjectIdString(suppliedId)) {
        throw new Error("_id sản phẩm import không hợp lệ");
      }

      return {
        data: validateProductInput(value),
        mongoId: typeof suppliedId === "string" ? suppliedId.toLowerCase() : null,
        legacyId:
          (typeof record.legacyId === "string" && record.legacyId.trim()) ||
          (typeof record.id === "string" && record.id.trim()) ||
          "",
      };
    });

    const suppliedIds = products.flatMap((product) =>
      product.mongoId ? [product.mongoId] : [],
    );
    if (new Set(suppliedIds).size !== suppliedIds.length) {
      return apiError(new Error("File import có _id sản phẩm bị trùng"), 400);
    }

    const existingLegacyIdMap = await ensureLegacyProductIdMigration();
    const { value: result, syncVersion } = await runWithSyncChange(
      { entity: "catalog", entityId: "main", operation: "reset" },
      async (session) => {
        const previous = await ProductModel.find({})
          .session(session)
          .lean();

        const legacyIdMap = { ...existingLegacyIdMap };
        const previousById = new Map<string, Record<string, unknown>>(
          previous.map((item: { _id: unknown }) => [
            String(item._id),
            item as unknown as Record<string, unknown>,
          ]),
        );
        const assignedProducts = products.map((product) => {
          const matchedLegacyId = product.legacyId
            ? legacyIdMap[product.legacyId]
            : undefined;
          const mongoId = product.mongoId ?? matchedLegacyId ?? new Types.ObjectId().toHexString();
          const existing = previousById.get(mongoId);

          if (product.legacyId) legacyIdMap[product.legacyId] = mongoId;
          const deletedServerImageIds = Array.isArray(existing?.deletedServerImageIds)
            ? existing.deletedServerImageIds.filter(
                (imageId): imageId is string => typeof imageId === "string",
              )
            : [];
          const deletedServerImageIdSet = new Set(deletedServerImageIds);
          const existingServerImages = Array.isArray(existing?.serverImages)
            ? (existing.serverImages as typeof product.data.serverImages)
            : [];
          const mergedServerImages = new Map(
            existingServerImages
              .filter((image) => !deletedServerImageIdSet.has(image.id))
              .map((image) => [image.id, image] as const),
          );
          for (const image of product.data.serverImages) {
            if (!deletedServerImageIdSet.has(image.id)) {
              mergedServerImages.set(image.id, image);
            }
          }
          return {
            ...product.data,
            // Legacy Cloudinary payloads are retained verbatim; this import path
            // never migrates, updates, or deletes Cloudinary assets.
            images: Array.isArray(existing?.images) ? existing.images : [],
            internalImages: Array.isArray(existing?.internalImages)
              ? existing.internalImages
              : [],
            posters: Array.isArray(existing?.posters) ? existing.posters : [],
            // Imports may add or update image records, but omission from the
            // import payload never authorizes removal of existing server images.
            serverImages: Array.from(mergedServerImages.values()),
            // Keep deletion tombstones across imports so stale exports cannot
            // reintroduce images that were explicitly removed.
            deletedServerImageIds,
            serverImageSequence: Math.max(
              Number(existing?.serverImageSequence) || 0,
              product.data.serverImages.reduce((maximum, image) => {
                const match = image.id.match(new RegExp(`^${mongoId}-(\\d+)\\.`));
                return match ? Math.max(maximum, Number(match[1])) : maximum;
              }, 0),
            ),
            _id: new Types.ObjectId(mongoId),
          };
        });
        const assignedIds = assignedProducts.map((product) => product._id.toHexString());
        if (new Set(assignedIds).size !== assignedIds.length) {
          throw new Error("File import có sản phẩm trùng _id MongoDB");
        }

        if (assignedProducts.length > 0) {
          await ProductModel.bulkWrite(
            assignedProducts.map((product) => ({
              replaceOne: {
                filter: { _id: product._id },
                replacement: product,
                upsert: true,
              },
            })),
            { ordered: true, session },
          );
        }
        // Import is upsert-only. Products omitted from an import file are retained;
        // deletion must be an explicit product-level action.

        const savedProducts = assignedProducts.length > 0
          ? await ProductModel.find({ _id: { $in: assignedProducts.map((product) => product._id) } })
              .session(session)
              .lean()
          : [];

        await AppStateModel.updateOne(
          { key: "main" },
          {
            $set: { legacyProductIdMap: legacyIdMap },
            $setOnInsert: { key: "main" },
          },
          { upsert: true, runValidators: true, session },
        );

        return { previous, products: savedProducts, legacyIdMap };
      },
    );



    return jsonNoStore({
      ok: true,
      count: products.length,
      products: result.products.map(serializeProductRecord),
      legacyIdMap: result.legacyIdMap,
      syncVersion,
    });
  } catch (error) {
    return apiError(error, 400);
  }
}
