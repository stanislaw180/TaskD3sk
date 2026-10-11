import { SESSION_COOKIE, clearSessionCookie, jsonError, methodNotAllowed, revokeSessionByToken, sameOrigin } from "@/lib/server-auth";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return Response.json({ error: "Nieprawidłowe żądanie." }, { status: 403 });
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (token) await revokeSessionByToken(token);
    await clearSessionCookie();
    return Response.json({ success: true });
  } catch (error) { return jsonError(error, "Nie udało się wylogować. Spróbuj ponownie."); }
}
export async function GET() { return methodNotAllowed(); }
