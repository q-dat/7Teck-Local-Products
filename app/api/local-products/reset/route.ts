import { apiError, jsonNoStore } from "@/lib/http";
import { runWithSyncChange } from "@/lib/sync";
import AppStateModel from "@/models/AppState";
import ProductModel from "@/models/Product";

export const runtime = "nodejs";

export async function DELETE() {
  try {
    const { syncVersion } = await runWithSyncChange(
      { entity: "catalog", entityId: "main", operation: "reset" },
      async (session) => {
        await Promise.all([
          ProductModel.deleteMany({}, { session }),
          AppStateModel.updateOne(
            { key: "main" },
            {
              $set: {
                settings: null,
                updatedAt: new Date(),
              },
              $setOnInsert: { key: "main" },
            },
            { upsert: true, runValidators: true, session },
          ),
        ]);

        return true;
      },
    );
    // Cloudinary cleanup intentionally disabled. Legacy assets remain untouched.
    return jsonNoStore({ ok: true, syncVersion });
  } catch (error) {
    return apiError(error);
  }
}
