import { z } from "zod";
import { db } from "@/db";
import { sendPasswordResetEmail } from "@/lib/email";
import { AuthError, createPasswordResetToken, jsonError, methodNotAllowed, normalizeEmail, rateLimit, RESET_TOKEN_TTL_MINUTES, sameOrigin } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const schema = z.object({ email: z.string().trim().toLowerCase().email("Podaj poprawny adres e-mail.") });

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    let body: unknown;
    try { body = await request.json(); } catch { throw new AuthError("Nieprawidłowe dane formularza.", 400, "INVALID_BODY"); }
    const values = schema.parse(body);
    const email = normalizeEmail(values.email);
    await rateLimit({ request, action: "forgot:ip", limit: 15, windowSeconds: 3600 });
    await rateLimit({ request, action: "forgot:email", scope: email, limit: 3, windowSeconds: 3600 });
    const user = await db.query.users.findFirst({ where: (fields, { eq }) => eq(fields.email, email) });
    if (!user || !user.emailVerified) return Response.json({ success: true });
    const { token } = await createPasswordResetToken(user.id);
    const baseUrl = (process.env.APP_BASE_URL || new URL(request.url).origin).replace(/\/$/, "");
    const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await sendPasswordResetEmail({ to: user.email, firstName: user.firstName, resetUrl, expiresMinutes: RESET_TOKEN_TTL_MINUTES });
    return Response.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Nieprawidłowe dane formularza.", code: "VALIDATION" }, { status: 400 });
    return jsonError(error, "Nie udało się wysłać wiadomości. Spróbuj ponownie.");
  }
}
export async function GET() { return methodNotAllowed(); }
