import { jsonNoStore } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Cloudinary handlers are intentionally dormant. Their original implementation
// is retained below for a future, explicitly approved reactivation.

/*
import { createCloudinaryUploadSignature } from "@/lib/cloudinary";
import { apiError, jsonNoStore } from "@/lib/http";

export const runtime = "nodejs";

export async function POST() {
  try {
    return jsonNoStore({ ok: true, ...createCloudinaryUploadSignature() });
  } catch (error) {
    return apiError(error, 500);
  }
}

*/

export async function POST() {
  return jsonNoStore(
    { ok: false, message: "Cloudinary upload is disabled; use serverImages." },
    { status: 410 },
  );
}

export async function DELETE() {
  return jsonNoStore(
    { ok: false, message: "Cloudinary deletion is disabled." },
    { status: 410 },
  );
}
