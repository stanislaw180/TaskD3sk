import { z } from "zod";
import { randomInt } from "node:crypto";
import { db } from "@/db";
import { companies, companyMembers, users, verificationCodes, workspaces } from "@/db/schema";
import { EmailDeliveryError, sendVerificationEmail } from "@/lib/email";
import { makeEmptyWorkspace } from "@/lib/jobflow";
import { AuthError, createVerificationCode, hashSecret, isPasswordPolicyValid, hashPassword, methodNotAllowed, normalizeEmail, rateLimit, RateLimitError, sameOrigin, VERIFICATION_CODE_TTL_MINUTES } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const schema = z.object({
  firstName: z.string().trim().min(1, "Imię jest wymagane.").max(50, "Imię jest zbyt długie."),
  companyName: z.string().trim().min(1, "Nazwa firmy jest wymagana.").max(100, "Nazwa firmy jest zbyt długa."),
  email: z.string().trim().toLowerCase().email("Podaj poprawny adres e-mail.").max(254),
  password: z.string().min(8, "Hasło musi mieć co najmniej 8 znaków.").max(72, "Hasło może mieć maksymalnie 72 znaki."),
  confirmPassword: z.string(),
}).refine(values => values.password === values.confirmPassword, { message: "Hasła muszą być identyczne.", path: ["confirmPassword"] });

export async function POST(request: Request) {
  try {
    console.info("[AUTH] Registration started.");
    if (!sameOrigin(request)) return json({ success: false, error: "Nieprawidłowe żądanie.", code: "BAD_ORIGIN" }, 403);
    await rateLimit({ request, action: "register:ip", limit: 10, windowSeconds: 3600 });

    let raw: unknown;
    try { raw = await request.json(); } catch { return json({ success: false, error: "Nieprawidłowy format danych.", code: "INVALID_JSON" }, 400); }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return json({ success: false, error: parsed.error.issues[0]?.message || "Nieprawidłowe dane formularza.", code: "VALIDATION" }, 400);
    const values = parsed.data;
    const email = normalizeEmail(values.email);
    await rateLimit({ request, action: "register:email", scope: email, limit: 5, windowSeconds: 3600 });
    if (!isPasswordPolicyValid(values.password)) return json({ success: false, error: "Hasło musi mieć od 8 do 72 znaków.", code: "WEAK_PASSWORD" }, 400);

    const existing = await db.query.users.findFirst({ where: (fields, { eq }) => eq(fields.email, email) });
    console.info(`[AUTH] User lookup completed (exists=${Boolean(existing)}).`);

    // Recovery path: an unverified account must never trap the user.
    if (existing && !existing.emailVerified) {
      const verification = await createVerificationCode(existing.id);
      console.info(`[AUTH] Verification code generated for existing unverified account (tokenId=${verification.token.id}).`);
      console.info("[AUTH] Sending verification email.");
      const sent = await sendVerificationEmail({ to: existing.email, firstName: existing.firstName, code: verification.code, expiresMinutes: VERIFICATION_CODE_TTL_MINUTES });
      console.info(`[AUTH] Registration completed for existing unverified account (messageId=${sent.messageId}).`);
      return json({ success: true, requiresVerification: true, alreadyRegistered: true, email: existing.email, emailId: sent.messageId, message: "Ten adres ma już niezweryfikowane konto. Wysłaliśmy nowy kod weryfikacyjny." }, 200);
    }
    if (existing) return json({ success: false, error: "Konto z tym adresem e-mail już istnieje.", code: "EMAIL_EXISTS" }, 409);

    // Send the verification email BEFORE persisting anything, so a delivery
    // failure can never leave an unverified account without a usable code.
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    const expiresAt = new Date(Date.now() + VERIFICATION_CODE_TTL_MINUTES * 60_000);
    console.info("[AUTH] Verification code generated.");
    console.info("[AUTH] Sending verification email.");
    const sent = await sendVerificationEmail({ to: email, firstName: values.firstName, code, expiresMinutes: VERIFICATION_CODE_TTL_MINUTES });

    const passwordHash = await hashPassword(values.password);
    const created = await db.transaction(async tx => {
      const [user] = await tx.insert(users).values({ firstName: values.firstName, email, passwordHash, emailVerified: false }).returning();
      const [company] = await tx.insert(companies).values({ name: values.companyName, ownerId: user.id }).returning();
      await tx.insert(companyMembers).values({ companyId: company.id, userId: user.id, role: "owner" });
      await tx.insert(workspaces).values({ id: company.id, companyId: company.id, name: company.name, data: makeEmptyWorkspace(company.id, user.firstName, user.email, company.name) });
      await tx.insert(verificationCodes).values({ userId: user.id, codeHash: hashSecret(code), expiresAt });
      return { user, company };
    });
    console.info(`[AUTH] Registration completed (userId=${created.user.id}, messageId=${sent.messageId}).`);
    return json({ success: true, requiresVerification: true, email: created.user.email, companyId: created.company.id, emailId: sent.messageId, message: "Kod weryfikacyjny został wysłany." }, 200);
  } catch (error) {
    if (error instanceof EmailDeliveryError) {
      console.error(`[AUTH] Registration aborted because the verification email could not be sent: ${error.message}`);
      return json({ success: false, error: "Nie udało się wysłać kodu weryfikacyjnego, więc konto nie zostało utworzone.", code: error.providerCode || "EMAIL_FAILED", providerError: error.message }, error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 502);
    }
    if (error instanceof RateLimitError) return json({ success: false, error: error.message, code: "RATE_LIMITED", retryAfterSeconds: error.retryAfterSeconds }, 429);
    if (error instanceof AuthError) return json({ success: false, error: error.message, code: error.code }, error.status);
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505") return json({ success: false, error: "Konto z tym adresem e-mail już istnieje.", code: "EMAIL_EXISTS" }, 409);
    console.error(`[AUTH] Registration failed: ${error instanceof Error ? error.message : "Unknown server error"}`);
    return json({ success: false, error: "Nie udało się utworzyć konta. Spróbuj ponownie.", code: "REGISTRATION_FAILED" }, 500);
  }
}
export async function GET() { return methodNotAllowed(); }
