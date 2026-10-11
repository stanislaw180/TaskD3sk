import { z } from "zod";
import { AuthError, RateLimitError, rateLimit, sameOrigin } from "@/lib/server-auth";
import { sendEmail, EmailDeliveryError } from "@/lib/brevo";

export const dynamic = "force-dynamic";
const requestSchema = z.object({ to: z.string().trim().email("Podaj poprawny adres e-mail.") });
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Development-only Brevo diagnostic.
 *
 * Protected by three independent gates:
 *   1. EMAIL_TEST_ENDPOINT_ENABLED must be exactly "true".
 *   2. The recipient must be the explicitly configured BREVO_TEST_RECIPIENT.
 *   3. Per-IP rate limiting.
 *
 * It reports whether Brevo ACCEPTED the request plus the provider messageId.
 * It deliberately does not claim delivery: Brevo's send endpoint returns
 * acceptance, and delivered/bounced state is only visible in Brevo's logs.
 */
export async function POST(request: Request) {
  try {
    if (process.env.EMAIL_TEST_ENDPOINT_ENABLED !== "true") return json({ success: false, error: "Test wysyłki e-mail jest wyłączony.", code: "TEST_ENDPOINT_DISABLED" }, 404);
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    await rateLimit({ request, action: "test-email:ip", limit: 5, windowSeconds: 3600 });

    let raw: unknown;
    try { raw = await request.json(); } catch { throw new AuthError("Żądanie musi zawierać prawidłowy JSON.", 400, "INVALID_JSON"); }
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) return json({ success: false, error: parsed.error.issues[0]?.message || "Podaj poprawny adres e-mail.", code: "VALIDATION" }, 400);

    const allowedRecipient = process.env.BREVO_TEST_RECIPIENT?.trim().toLowerCase();
    if (!allowedRecipient) return json({ success: false, error: "BREVO_TEST_RECIPIENT nie jest skonfigurowany.", code: "TEST_RECIPIENT_MISSING" }, 503);
    if (parsed.data.to.trim().toLowerCase() !== allowedRecipient) return json({ success: false, error: "Test endpoint przyjmuje wyłącznie adres BREVO_TEST_RECIPIENT.", code: "TEST_RECIPIENT_REJECTED" }, 400);

    console.info(`[AUTH] Test email requested (toDomain=${parsed.data.to.split("@").at(-1)?.toLowerCase()}).`);
    const result = await sendEmail({
      to: parsed.data.to,
      subject: "TaskDesk — test wysyłki Brevo",
      text: "To jest test wysyłki e-mail przez Brevo z serwera TaskDesk. Wiadomość nie zawiera kodu weryfikacyjnego.",
      html: "<p>To jest test wysyłki e-mail przez Brevo z serwera TaskDesk. Wiadomość nie zawiera kodu weryfikacyjnego.</p>",
    });
    console.info(`[AUTH] Test email accepted by Brevo (messageId=${result.messageId}).`);
    return json({ success: true, messageId: result.messageId, accepted: true, delivered: null, note: "accepted by Brevo; delivery status is visible only in the Brevo transactional log." });
  } catch (error) {
    if (error instanceof EmailDeliveryError) return json({ success: false, error: error.message, code: error.providerCode || "BREVO_ERROR" }, error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 502);
    if (error instanceof RateLimitError) return json({ success: false, error: error.message, code: "RATE_LIMITED", retryAfterSeconds: error.retryAfterSeconds }, 429);
    if (error instanceof AuthError) return json({ success: false, error: error.message, code: error.code }, error.status);
    console.error(`[AUTH] Test email failed: ${error instanceof Error ? error.message : "Unknown server error"}`);
    return json({ success: false, error: "Nie udało się wysłać testowego e-maila.", code: "TEST_EMAIL_FAILED" }, 500);
  }
}

export async function GET() { return json({ success: false, error: "Użyj POST do testu wysyłki e-mail.", code: "METHOD_NOT_ALLOWED" }, 405); }
