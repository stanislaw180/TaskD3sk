import { getWorkspaceForAuth, jsonError, methodNotAllowed, publicUser, requireAuth } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const auth = await requireAuth();
    const workspace = await getWorkspaceForAuth(auth);
    if (!workspace) return Response.json({ success: false, error: "Nie znaleziono workspace’u.", code: "NO_WORKSPACE" }, { status: 404, headers: { "Cache-Control": "no-store" } });
    return Response.json({ success: true, user: publicUser(auth.user), company: auth.company, onboarded: workspace.data.profile.onboarded }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return jsonError(error, "Sesja wygasła. Zaloguj się ponownie."); }
}
export async function POST() { return methodNotAllowed(); }
