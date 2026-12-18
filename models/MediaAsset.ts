import { Schema, model, models, type Model } from "mongoose";

export type MediaAssetDocument = {
  assetId: string;
  storageKey: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  createdAt: string;
  updatedAt: string;
};

const mediaAssetSchema = new Schema<MediaAssetDocument>(
  {
    assetId: { type: String, required: true, unique: true, index: true },
    storageKey: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: true, index: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { collection: "media_assets", versionKey: false, id: false },
);

const MediaAssetModel =
  (models.MediaAsset as Model<MediaAssetDocument> | undefined) ??
  model<MediaAssetDocument>("MediaAsset", mediaAssetSchema);

export default MediaAssetModel;
