import { Schema, model, models } from "mongoose";

const PRODUCT_CONTENT_TYPES = [
  "technology",
  "realEstate",
  "rental",
  "propertyRental",
] as const;

const productImageSchema = new Schema(
  {
    id: { type: String, required: true },
    assetId: { type: String, default: "", index: true },
    name: { type: String, required: true },
    dataUrl: { type: String, default: "" },
    size: { type: Number, required: true },
    type: { type: String, required: true },
    createdAt: { type: String, required: true },
    publicId: { type: String, default: "" },
    version: { type: Number, default: 0 },
  },
  { _id: false },
);

const productPosterSchema = new Schema(
  {
    id: { type: String, required: true },
    assetId: { type: String, default: "", index: true },
    fileName: { type: String, required: true },
    posterName: { type: String, required: true },
    url: { type: String, default: "" },
    publicId: { type: String, default: "" },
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
    posters: { type: [productPosterSchema], default: [] },
    isDone: { type: Boolean, default: false },
    doneAt: { type: String, default: "" },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true, index: true },
  },
  { collection: "products", versionKey: false, id: false },
);

const ProductModel =
  models.LocalProduct || model("LocalProduct", productSchema);

export default ProductModel;
