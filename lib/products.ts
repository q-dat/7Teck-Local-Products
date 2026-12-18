import type { ProductInput, ProductRecord, ProductImageRecord } from "@/types/local-products";
import { connectMongo } from "@/lib/mongodb";
import AppStateModel from "@/models/AppState";
import ProductModel from "@/models/Product";
import MediaAssetModel from "@/models/MediaAsset";
import { isMongoObjectIdString } from "@/lib/mongo-id";
import { getMediaAssetUrl, isLocalMediaUrl, isMediaAssetId } from "@/lib/media-storage";

export { isMongoObjectIdString } from "@/lib/mongo-id";

type AssetLike = { assetId?: unknown };

const collectAssetIds = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const assetId = (item as AssetLike).assetId;
    return isMediaAssetId(assetId) ? [assetId] : [];
  });
};

export const getProductAssetIds = (product: unknown): string[] => {
  if (!product || typeof product !== "object") return [];
  const record = product as {
    images?: unknown;
    internalImages?: unknown;
    posters?: unknown;
  };
  return [
    ...collectAssetIds(record.images),
    ...collectAssetIds(record.internalImages),
    ...collectAssetIds(record.posters),
  ];
};

export const getExistingMediaAssetIds = async (products: unknown[]): Promise<Set<string>> => {
  await connectMongo();
  const assetIds = [...new Set(products.flatMap(getProductAssetIds))];
  if (assetIds.length === 0) return new Set<string>();
  const assets = await MediaAssetModel.find({ assetId: { $in: assetIds } })
    .select({ assetId: 1, _id: 0 })
    .lean();
  return new Set(assets.map((asset) => String(asset.assetId)));
};

const normalizeImageInput = (value: unknown): ProductImageRecord | null => {
  if (!value || typeof value !== "object") return null;
  const image = value as Record<string, unknown>;
  const assetId = image.assetId;
  if (!isMediaAssetId(assetId) || !isLocalMediaUrl(image.dataUrl, assetId)) {
    return null;
  }
  if (
    typeof image.id !== "string" ||
    typeof image.name !== "string" ||
    typeof image.dataUrl !== "string" ||
    typeof image.size !== "number" ||
    typeof image.type !== "string" ||
    typeof image.createdAt !== "string"
  ) {
    throw new Error("Metadata ảnh không hợp lệ");
  }
  return {
    id: image.id,
    assetId,
    name: image.name,
    dataUrl: getMediaAssetUrl(assetId),
    size: image.size,
    type: image.type,
    createdAt: image.createdAt,
    publicId: "",
    version: typeof image.version === "number" ? image.version : 1,
  };
};

const normalizePosterInput = (value: unknown) => {
  if (!value || typeof value !== "object") return null;
  const poster = value as Record<string, unknown>;
  const assetId = poster.assetId;
  if (!isMediaAssetId(assetId) || !isLocalMediaUrl(poster.url, assetId)) {
    return null;
  }
  if (
    typeof poster.id !== "string" ||
    typeof poster.fileName !== "string" ||
    typeof poster.posterName !== "string" ||
    typeof poster.url !== "string" ||
    typeof poster.createdAt !== "string"
  ) {
    throw new Error("Metadata Poster không hợp lệ");
  }
  return {
    id: poster.id,
    assetId,
    fileName: poster.fileName,
    posterName: poster.posterName,
    url: getMediaAssetUrl(assetId),
    publicId: "",
    version: typeof poster.version === "number" ? poster.version : 1,
    createdAt: poster.createdAt,
  };
};

export const validateProductInput = async (
  value: unknown,
  knownAssetIds?: ReadonlySet<string>,
): Promise<ProductInput> => {
  if (!value || typeof value !== "object") {
    throw new Error("Sản phẩm không hợp lệ");
  }
  const product = value as Partial<ProductRecord> & Record<string, unknown>;
  if (typeof product.name !== "string" || !product.name.trim()) {
    throw new Error("Sản phẩm thiếu tên");
  }

  const images = Array.isArray(product.images)
    ? product.images.map(normalizeImageInput).filter((image): image is ProductImageRecord => image !== null)
    : [];
  const internalImages = Array.isArray(product.internalImages)
    ? product.internalImages.map(normalizeImageInput).filter((image): image is ProductImageRecord => image !== null)
    : [];
  const posters = Array.isArray(product.posters)
    ? product.posters.map(normalizePosterInput).filter((poster): poster is NonNullable<ReturnType<typeof normalizePosterInput>> => poster !== null)
    : [];

  const assetIds = [
    ...images.map((image) => image.assetId),
    ...internalImages.map((image) => image.assetId),
    ...posters.map((poster) => poster.assetId),
  ];
  let existingAssetIds = knownAssetIds;
  if (!existingAssetIds) {
    await connectMongo();
    const existingAssets = assetIds.length > 0
      ? await MediaAssetModel.find({ assetId: { $in: assetIds } })
          .select({ assetId: 1, _id: 0 })
          .lean()
      : [];
    existingAssetIds = new Set(existingAssets.map((asset) => String(asset.assetId)));
  }

  const fields = { ...product };
  delete fields._id;
  delete fields.id;
  delete fields.legacyId;

  return {
    ...(fields as ProductInput),
    fullName: typeof product.fullName === "string" ? product.fullName : "",
    categoryGroup:
      typeof product.categoryGroup === "string" ? product.categoryGroup : "",
    images: images.filter((image) => existingAssetIds.has(image.assetId ?? "")),
    internalImages: internalImages.filter((image) => existingAssetIds.has(image.assetId ?? "")),
    posters: posters.filter((poster) => existingAssetIds.has(poster.assetId ?? "")),
  };
};

const normalizeProductMedia = (source: Record<string, unknown>) => {
  const normalizeImageArray = (value: unknown): ProductImageRecord[] =>
    Array.isArray(value)
      ? value.map(normalizeImageInput).filter((image): image is ProductImageRecord => image !== null)
      : [];
  const normalizePosterArray = (value: unknown) =>
    Array.isArray(value)
      ? value.map(normalizePosterInput).filter((poster): poster is NonNullable<ReturnType<typeof normalizePosterInput>> => poster !== null)
      : [];
  return {
    images: normalizeImageArray(source.images),
    internalImages: normalizeImageArray(source.internalImages),
    posters: normalizePosterArray(source.posters),
  };
};

export const serializeProductRecord = (value: unknown): ProductRecord => {
  if (!value || typeof value !== "object") {
    throw new Error("Sản phẩm MongoDB không hợp lệ");
  }
  const source = value as Record<string, unknown>;
  const mongoId = source._id;
  if (
    !mongoId ||
    (typeof mongoId !== "string" && typeof mongoId !== "object")
  ) {
    throw new Error("Sản phẩm MongoDB thiếu _id");
  }
  const fields = { ...source };
  delete fields._id;
  delete fields.id;
  return {
    ...fields,
    ...normalizeProductMedia(source),
    fullName: typeof source.fullName === "string" ? source.fullName : "",
    _id: String(mongoId),
  } as ProductRecord;
};

let legacyProductIndexesChecked = false;

export const ensureLegacyProductIdMigration = async (): Promise<
  Record<string, string>
> => {
  await connectMongo();

  const legacyProducts = await ProductModel.collection
    .find({ id: { $exists: true } })
    .project<{ _id: unknown; id: unknown }>({ _id: 1, id: 1 })
    .toArray();
  const appState = (await AppStateModel.findOne(
    { key: "main" },
    { legacyProductIdMap: 1, _id: 0 },
  ).lean()) as { legacyProductIdMap?: unknown } | null;
  const storedMap = appState?.legacyProductIdMap;
  const legacyIdMap: Record<string, string> = {};
  if (storedMap && typeof storedMap === "object" && !Array.isArray(storedMap)) {
    Object.entries(storedMap as Record<string, unknown>).forEach(
      ([legacyId, mongoId]) => {
        if (legacyId.trim() && isMongoObjectIdString(mongoId)) {
          legacyIdMap[legacyId] = mongoId;
        }
      },
    );
  }

  legacyProducts.forEach((product) => {
    const legacyId = typeof product.id === "string" ? product.id.trim() : "";
    const mongoId = product._id ? String(product._id) : "";
    if (legacyId && isMongoObjectIdString(mongoId)) {
      legacyIdMap[legacyId] = mongoId;
    }
  });

  if (legacyProducts.length > 0) {
    await AppStateModel.updateOne(
      { key: "main" },
      {
        $set: { legacyProductIdMap: legacyIdMap },
        $setOnInsert: { key: "main" },
      },
      { upsert: true, runValidators: true },
    );
  }

  if (!legacyProductIndexesChecked || legacyProducts.length > 0) {
    const productIndexes = await ProductModel.collection
      .indexes()
      .catch((error: unknown) => {
        if (
          error &&
          typeof error === "object" &&
          "code" in error &&
          error.code === 26
        ) {
          return [];
        }
        throw error;
      });
    await Promise.all(
      productIndexes
        .filter((index) => index.name !== "_id_" && "id" in index.key)
        .map((index) =>
          ProductModel.collection
            .dropIndex(index.name!)
            .catch((error: unknown) => {
              if (
                error &&
                typeof error === "object" &&
                "code" in error &&
                error.code === 27
              ) {
                return;
              }
              throw error;
            }),
        ),
    );
    legacyProductIndexesChecked = true;
  }

  if (legacyProducts.length > 0) {
    await ProductModel.collection.updateMany(
      { id: { $exists: true } },
      { $unset: { id: "" } },
    );
  }

  return legacyIdMap;
};
