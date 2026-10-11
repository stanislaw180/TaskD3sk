import { z } from "zod";
import { db } from "@/db";
import { sendVerificationEmail, EmailDeliveryError } from "@/lib/email";
import { AuthError, createVerificationCode, jsonError, methodNotAllowed, normalizeEmail, rateLimit, sameOrigin, VERIFICATION_CODE_TTL_MINUTES } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const schema = z.object({ email: z.string().trim().toLowerCase().email("Podaj poprawny adres e-mail.") });
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  try {
    console.info("[AUTH] Resend-code request started.");
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    let raw: unknown;
    try { raw = await request.json(); } catch { throw new AuthError("Nieprawidłowy format JSON.", 400, "INVALID_JSON"); }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return json({ success: false, error: parsed.error.issues[0]?.message || "Podaj poprawny adres e-mail.", code: "VALIDATION" }, 400);
    const email = normalizeEmail(parsed.data.email);
    await rateLimit({ request, action: "resend-code:cooldown", scope: email, limit: 1, windowSeconds: 45 });
    await rateLimit({ request, action: "resend-code:hourly", scope: email, limit: 5, windowSeconds: 3600 });
    await rateLimit({ request, action: "resend-code:ip", limit: 20, windowSeconds: 3600 });
    const user = await db.query.users.findFirst({ where: (fields, { eq }) => eq(fields.email, email) });
    // Avoid disclosing account existence; unverified users still get a useful resend flow.
    if (!user || user.emailVerified) return json({ success: true });
    const verification = await createVerificationCode(user.id);
    console.info(`[AUTH] Verification code generated (userId=${user.id}, tokenId=${verification.token.id}, expiresAt=${verification.expiresAt.toISOString()}).`);
    const sent = await sendVerificationEmail({ to: user.email, firstName: user.firstName, code: verification.code, expiresMinutes: VERIFICATION_CODE_TTL_MINUTES });
    console.info(`[AUTH] Resend verification email accepted (messageId=${sent.messageId}).`);
    return json({ success: true, emailId: sent.messageId });
  } catch (error) {
    if (error instanceof EmailDeliveryError) return json({ success: false, error: "Nie udało się wysłać kodu weryfikacyjnego. Spróbuj ponownie za chwilę.", code: error.providerCode || "BREVO_ERROR", providerError: error.message }, error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 502);
    if (error instanceof AuthError) return json({ success: false, error: error.message, code: error.code }, error.status);
    if (error instanceof z.ZodError) return json({ success: false, error: error.issues[0]?.message || "Nieprawidłowe dane.", code: "VALIDATION" }, 400);
    console.error(`[AUTH] Resend-code handler error: ${error instanceof Error ? error.message : "Unknown server error"}`);
    return json({ success: false, error: "Nie udało się wysłać kodu. Spróbuj ponownie.", code: "RESEND_CODE_FAILED" }, 500);
  }
}
export async function GET() { return json({ success: false, error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }, 405); }
