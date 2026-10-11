import { db } from "@/db";
import { companies, users, workspaces } from "@/db/schema";
import { AuthError, jsonError, normalizeEmail, requireAuth, sameOrigin, validWorkspace } from "@/lib/server-auth";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await requireAuth();
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, auth.company.id)).limit(1);
    if (!workspace) throw new AuthError("Nie znaleziono workspace’u.", 404, "NO_WORKSPACE");
    return Response.json({ data: workspace.data });
  } catch (error) { return jsonError(error, "Nie udało się pobrać danych workspace’u."); }
}

export async function PUT(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    const auth = await requireAuth();
    const data = await request.json();
    if (!validWorkspace(data) || data.id !== auth.company.id) throw new AuthError("Nieprawidłowe dane workspace’u.", 400, "INVALID_WORKSPACE");
    if (normalizeEmail(data.profile.email) !== auth.user.email) throw new AuthError("Zmiana adresu e-mail wymaga osobnej weryfikacji.", 403, "EMAIL_CHANGE_FORBIDDEN");
    await db.transaction(async tx => {
      await tx.update(workspaces).set({ name: data.profile.companyName, data, updatedAt: new Date() }).where(eq(workspaces.id, auth.company.id));
      await tx.update(users).set({ firstName: data.profile.firstName, updatedAt: new Date() }).where(eq(users.id, auth.user.id));
      await tx.update(companies).set({ name: data.profile.companyName, businessType: data.profile.businessType, companySize: data.profile.companySize, updatedAt: new Date() }).where(eq(companies.id, auth.company.id));
    });
    return Response.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ error: "Nieprawidłowe dane workspace’u.", code: "INVALID_WORKSPACE" }, { status: 400 });
    return jsonError(error, "Nie udało się zapisać danych. Spróbuj ponownie.");
  }
}
