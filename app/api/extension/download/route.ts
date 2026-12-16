import { access } from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import { ZipArchive } from "archiver";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCE_DIRECTORY = path.join(
  process.cwd(),
  "lib",
  "browser-extension",
  "7teck-unified-extension",
);

async function createExtensionZip(): Promise<Buffer> {
  await access(path.join(SOURCE_DIRECTORY, "manifest.json"));

  return new Promise<Buffer>((resolve, reject) => {
    const archive = new ZipArchive({
      zlib: { level: 9 },
    });

    const output = new PassThrough();
    const chunks: Uint8Array[] = [];

    const handleError = (error: Error): void => {
      archive.abort();
      output.destroy();
      reject(error);
    };

    archive.once("error", handleError);
    output.once("error", handleError);

    output.on("data", (chunk: Uint8Array) => {
      chunks.push(Buffer.from(chunk));
    });

    output.once("end", () => {
      resolve(Buffer.concat(chunks));
    });

    archive.pipe(output);

    // Put extension files directly at the ZIP root.
    archive.directory(SOURCE_DIRECTORY, false);

    void archive.finalize().catch(handleError);
  });
}

export async function GET(): Promise<Response> {
  try {
    const zipBuffer = await createExtensionZip();

    return new Response(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition":
          'attachment; filename="local-posting-extension.zip"',
        "Content-Length": String(zipBuffer.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error: unknown) {
    console.error("Extension download failed:", error);

    return Response.json(
      { message: "Không thể đóng gói Chrome Extension." },
      { status: 500 },
    );
  }
}
