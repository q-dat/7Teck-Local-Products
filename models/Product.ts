import { Schema, model, models } from "mongoose";
import type { InferSchemaType, Model } from "mongoose";

const PRODUCT_CONTENT_TYPES = [
  "technology",
  "realEstate",
  "rental",
  "propertyRental",
  "toys",
] as const;

const productImageSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    dataUrl: { type: String, required: true },
    size: { type: Number, required: true },
    type: { type: String, required: true },
    createdAt: { type: String, required: true },
    publicId: { type: String, required: true, index: true },
    version: { type: Number, default: 0 },
  },
  { _id: false },
);

const serverImageSchema = new Schema(
  {
    id: { type: String, required: true },
    url: { type: String, required: true },
    size: { type: Number, required: true },
    type: { type: String, required: true },
    createdAt: { type: String, required: true },
    field: {
      type: String,
      enum: ["images", "internalImages", "posters"],
      required: true,
    },
  },
  { _id: false },
);

const productPosterSchema = new Schema(
  {
    id: { type: String, required: true },
    fileName: { type: String, required: true },
    posterName: { type: String, required: true },
    url: { type: String, required: true },
    publicId: { type: String, required: true, index: true },
    version: { type: Number, default: 0 },
    createdAt: { type: String, required: true },
  },
  { _id: false },
);

const productSchema = new Schema(
  {
    fullName: { type: String, default: "" },
    name: { type: String, required: true },
    description: { type: String, default: "" },
    pin: { type: String, default: "" },
    status: { type: String, default: "" },
    price: { type: Number, default: 0 },
    priceText: { type: String, default: "" },
    category: { type: String, default: "" },
    categoryGroup: { type: String, default: "" },
    contentType: {
      type: String,
      enum: [...PRODUCT_CONTENT_TYPES],
      default: "technology",
    },
    realEstateComment: { type: String, default: "" },
    images: { type: [productImageSchema], default: [] },
    internalImages: { type: [productImageSchema], default: [] },
    serverImages: { type: [serverImageSchema], default: [] },
    deletedServerImageIds: { type: [String], default: [] },
    serverImageSequence: { type: Number, default: 0, min: 0 },
    posters: { type: [productPosterSchema], default: [] },
    isDone: { type: Boolean, default: false },
    doneAt: { type: String, default: "" },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true, index: true },
  },
  { collection: "products", versionKey: false, id: false },
);

// InferSchemaType represents hydrated subdocument arrays as Mongoose
// DocumentArray. API payloads and bulkWrite replacements are plain objects,
// so keep the model's persisted array fields as ordinary TypeScript arrays.
type ProductImageRecord = InferSchemaType<typeof productImageSchema>;
type ServerImageRecord = InferSchemaType<typeof serverImageSchema>;
type ProductPosterRecord = InferSchemaType<typeof productPosterSchema>;

type InferredProductSchema = InferSchemaType<typeof productSchema>;
type ProductSchema = Omit<
  InferredProductSchema,
  "images" | "internalImages" | "serverImages" | "posters"
> & {
  images: ProductImageRecord[];
  internalImages: ProductImageRecord[];
  serverImages: ServerImageRecord[];
  posters: ProductPosterRecord[];
};

const cachedProductModel = models.LocalProduct as
  Model<ProductSchema> | undefined;

const ProductModel: Model<ProductSchema> =
  cachedProductModel ?? model<ProductSchema>("LocalProduct", productSchema);

export default ProductModel;
