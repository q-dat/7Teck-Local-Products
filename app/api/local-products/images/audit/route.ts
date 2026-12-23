import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { apiError, jsonNoStore } from "@/lib/http";
import { connectMongo } from "@/lib/mongodb";
import { getServerImageStorageDirectory } from "@/lib/server-images";
import ProductModel from "@/models/Product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SERVER_IMAGE_FILE_PATTERN =
  /^[a-f0-9]{24}-\d{3,}\.(?:jpg|jpeg|png|webp|gif|avif)$/i;

const isSameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  if (!origin) {
    const fetchSite = request.headers.get("sec-fetch-site");
    return fetchSite === null || fetchSite === "none" || fetchSite === "same-origin";
  }

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
};

type ServerImageDbReference = {
  productId: string;
  productName: string;
  id: string;
  url: string;
  size: number;
  type: string;
  field: string;
};

export async function GET(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return Response.json(
      { ok: false, message: "Yêu cầu không cùng nguồn với LocalPage." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const storageDirectory = await getServerImageStorageDirectory();
    await connectMongo();

    // This endpoint is deliberately read-only: it only reads directory entries,
    // file stats and MongoDB projections. It never repairs, deletes or writes data.
    const [directoryEntries, products] = await Promise.all([
      readdir(storageDirectory, { withFileTypes: true }),
      ProductModel.find(
        {},
        { _id: 1, name: 1, serverImages: 1 },
      ).lean(),
    ]);

    const diskFiles = await Promise.all(
      directoryEntries
        .filter(
          (entry) =>
            entry.isFile() && SERVER_IMAGE_FILE_PATTERN.test(entry.name),
        )
        .map(async (entry) => {
          const filePath = path.join(storageDirectory, entry.name);
          const fileStats = await stat(filePath);
          return {
            id: entry.name,
            size: fileStats.size,
            modifiedAt: fileStats.mtime.toISOString(),
          };
        }),
    );

    const dbReferences: ServerImageDbReference[] = products.flatMap((product) =>
      (product.serverImages ?? []).map((image) => ({
        productId: String(product._id),
        productName: product.name,
        id: image.id,
        url: image.url,
        size: image.size,
        type: image.type,
        field: image.field,
      })),
    );

    const referencesById = new Map<string, ServerImageDbReference[]>();
    for (const reference of dbReferences) {
      const references = referencesById.get(reference.id) ?? [];
      references.push(reference);
      referencesById.set(reference.id, references);
    }

    const filesById = new Map(diskFiles.map((file) => [file.id, file]));
    const filesWithoutDbRecord = diskFiles
      .filter((file) => !referencesById.has(file.id))
      .map((file) => ({
        ...file,
        status: "file_without_db_record" as const,
      }));

    const dbRecordsWithoutFile = dbReferences
      .filter((reference) => !filesById.has(reference.id))
      .map((reference) => ({
        ...reference,
        status: "db_record_without_file" as const,
      }));

    const duplicateDbRecords = Array.from(referencesById.entries())
      .filter(([, references]) => references.length > 1)
      .map(([id, references]) => ({ id, references }));

    const sizeMismatches = dbReferences.flatMap((reference) => {
      const file = filesById.get(reference.id);
      if (!file || file.size === reference.size) return [];
      return [{
        id: reference.id,
        productId: reference.productId,
        productName: reference.productName,
        dbSize: reference.size,
        diskSize: file.size,
      }];
    });

    return jsonNoStore({
      ok: true,
      readOnly: true,
      scannedAt: new Date().toISOString(),
      storageDirectory,
      scope: {
        scannedDirectory: "storage root only",
        excluded: [".variants", "subdirectories", "non-server-image filenames"],
        note: "No files, cache entries, manifest records or MongoDB documents are modified.",
      },
      summary: {
        productsScanned: products.length,
        diskImagesScanned: diskFiles.length,
        dbImageRecordsScanned: dbReferences.length,
        filesWithoutDbRecord: filesWithoutDbRecord.length,
        dbRecordsWithoutFile: dbRecordsWithoutFile.length,
        duplicateDbRecordIds: duplicateDbRecords.length,
        sizeMismatches: sizeMismatches.length,
      },
      filesWithoutDbRecord,
      dbRecordsWithoutFile,
      duplicateDbRecords,
      sizeMismatches,
    });
  } catch (error) {
    return apiError(error, 500);
  }
}
