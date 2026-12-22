import { writeFile } from "node:fs/promises";
import path from "node:path";
import { apiError, jsonNoStore } from "@/lib/http";
import { connectMongo } from "@/lib/mongodb";
import {
  ensureServerImageStorageDirectory,
  ServerImageStorageError,
} from "@/lib/server-images";
import { isMongoObjectIdString } from "@/lib/products";
import ProductModel from "@/models/Product";
import { Types } from "mongoose";
import { cacheServerImageFile } from "@/lib/server-image-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const ALLOWED_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const field = String(formData.get("field") ?? "");
    const productId = String(formData.get("productId") ?? "").toLowerCase();
    const storageDirectoryValue = formData.get("storageDirectory");

    if (!isMongoObjectIdString(productId)) {
      return apiError(new Error("_id sản phẩm không hợp lệ khi upload ảnh"), 400);
    }
    if (!(file instanceof File)) {
      return apiError(new Error("Thiếu tệp ảnh"), 400);
    }
    if (!["images", "internalImages", "posters"].includes(field)) {
      return apiError(new Error("Nhóm ảnh server không hợp lệ"), 400);
    }
    const extension = ALLOWED_EXTENSIONS[file.type];
    if (!extension) {
      return apiError(new Error("Định dạng ảnh không được hỗ trợ"), 415);
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      return apiError(new Error("Ảnh rỗng hoặc vượt giới hạn 25 MB"), 413);
    }

    const storageDirectory = await ensureServerImageStorageDirectory(
      storageDirectoryValue,
    );
    const buffer = Buffer.from(await file.arrayBuffer());

    await connectMongo();
    let imageId = "";

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const productResult: unknown = await ProductModel.findOneAndUpdate(
        { _id: new Types.ObjectId(productId) },
        { $inc: { serverImageSequence: 1 } },
        { new: true, projection: { _id: 1, serverImageSequence: 1 } },
      ).lean();

      if (
        typeof productResult !== "object" ||
        productResult === null ||
        Array.isArray(productResult) ||
        !("serverImageSequence" in productResult) ||
        typeof productResult.serverImageSequence !== "number"
      ) {
        throw new Error("Không tìm thấy sản phẩm hoặc không đọc được bộ đếm ảnh");
      }

      const sequence = productResult.serverImageSequence;
      if (!Number.isSafeInteger(sequence) || sequence < 1) {
        throw new Error("Không thể cấp số thứ tự ảnh hợp lệ");
      }
      imageId = `${productId}-${String(sequence).padStart(3, "0")}${extension}`;

      try {
        await writeFile(path.join(storageDirectory, imageId), buffer, { flag: "wx" });
        break;
      } catch (error) {
        if (
          attempt < 2 && error && typeof error === "object" &&
          "code" in error && error.code === "EEXIST"
        ) continue;
        throw error;
      }
    }

    if (!imageId) throw new Error("Không thể tạo tên ảnh server");

    // Generate fixed UI variants before returning so the first render can
    // stream the cache immediately. Original bytes remain untouched.
    await cacheServerImageFile(imageId).catch(() => undefined);

    return jsonNoStore({
      ok: true,
      image: {
        id: imageId,
        url: `/api/local-products/images/${imageId}`,
        size: file.size,
        type: file.type,
        createdAt: new Date().toISOString(),
        field,
      },
    });
  } catch (error) {
    return apiError(
      error,
      error instanceof ServerImageStorageError ? 400 : 500,
    );
  }
}
