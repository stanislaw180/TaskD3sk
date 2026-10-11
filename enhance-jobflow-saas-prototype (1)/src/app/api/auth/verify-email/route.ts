import { z } from "zod";
import { db } from "@/db";
import { AuthError, consumeVerificationCode, createSession, getWorkspaceByCompanyId, jsonError, methodNotAllowed, normalizeEmail, publicUser, rateLimit, sameOrigin } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const schema = z.object({ email: z.string().trim().toLowerCase().email("Podaj poprawny adres e-mail."), code: z.string().trim().regex(/^\d{6}$/, "Kod musi mieć 6 cyfr.") });

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    let body: unknown;
    try { body = await request.json(); } catch { throw new AuthError("Nieprawidłowe dane formularza.", 400, "INVALID_BODY"); }
    const values = schema.parse(body);
    const email = normalizeEmail(values.email);
    await rateLimit({ request, action: "verify:ip", limit: 40, windowSeconds: 600 });
    await rateLimit({ request, action: "verify:email", scope: email, limit: 20, windowSeconds: 600 });
    const user = await db.query.users.findFirst({ where: (fields, { eq }) => eq(fields.email, email) });
    if (!user) throw new AuthError("Nieprawidłowy kod weryfikacyjny.", 400, "INVALID_CODE");
    if (user.emailVerified) throw new AuthError("Adres e-mail jest już zweryfikowany. Możesz się zalogować.", 400, "ALREADY_VERIFIED", { email });
    await consumeVerificationCode(user.id, values.code);
    const membership = await db.query.companyMembers.findFirst({ where: (fields, { eq }) => eq(fields.userId, user.id) });
    const company = membership ? await db.query.companies.findFirst({ where: (fields, { eq }) => eq(fields.id, membership.companyId) }) : undefined;
    if (!membership || !company) throw new AuthError("Nie znaleziono firmy powiązanej z kontem.", 403, "NO_COMPANY");
    await createSession(user.id, company.id, true, request);
    const workspace = await getWorkspaceByCompanyId(company.id);
    const authUser = { id: user.id, firstName: user.firstName, email: user.email, emailVerified: true, companyId: company.id };
    return Response.json({ success: true, verified: true, user: publicUser(authUser), company, onboarded: workspace?.data.profile.onboarded ?? false });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Nieprawidłowe dane formularza.", code: "VALIDATION" }, { status: 400 });
    return jsonError(error, "Nie udało się zweryfikować kodu. Spróbuj ponownie.");
  }
}
export async function GET() { return methodNotAllowed(); }
