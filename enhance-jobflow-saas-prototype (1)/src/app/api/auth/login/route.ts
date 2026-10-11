import { z } from "zod";
import { db } from "@/db";
import { AuthError, createSession, getWorkspaceByCompanyId, isPasswordPolicyValid, jsonError, methodNotAllowed, normalizeEmail, rateLimit, sameOrigin, verifyPassword } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const schema = z.object({ email: z.string().trim().toLowerCase().email("Podaj poprawny adres e-mail."), password: z.string().min(1, "Podaj hasło."), remember: z.boolean().optional().default(true) });

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    let body: unknown;
    try { body = await request.json(); } catch { throw new AuthError("Nieprawidłowe dane formularza.", 400, "INVALID_BODY"); }
    const values = schema.parse(body);
    const email = normalizeEmail(values.email);
    await rateLimit({ request, action: "login:ip", limit: 20, windowSeconds: 900 });
    await rateLimit({ request, action: "login:email", scope: email, limit: 10, windowSeconds: 900 });
    const user = await db.query.users.findFirst({ where: (fields, { eq }) => eq(fields.email, email) });
    if (!user) {
      // Keep a similar response time without disclosing whether the email exists.
      await new Promise(resolve => setTimeout(resolve, 35));
      throw new AuthError("Nieprawidłowy e-mail lub hasło.", 401, "INVALID_CREDENTIALS");
    }
    const valid = isPasswordPolicyValid(values.password) && await verifyPassword(values.password, user.passwordHash);
    if (!valid) throw new AuthError("Nieprawidłowy e-mail lub hasło.", 401, "INVALID_CREDENTIALS");
    if (!user.emailVerified) throw new AuthError("Zweryfikuj swój adres e-mail, aby kontynuować.", 403, "EMAIL_NOT_VERIFIED", { email: user.email });
    const membership = await db.query.companyMembers.findFirst({ where: (fields, { eq }) => eq(fields.userId, user.id) });
    if (!membership) throw new AuthError("Twoje konto nie jest jeszcze przypisane do firmy.", 403, "NO_COMPANY");
    const company = await db.query.companies.findFirst({ where: (fields, { eq }) => eq(fields.id, membership.companyId) });
    if (!company) throw new AuthError("Nie znaleziono firmy powiązanej z kontem.", 403, "NO_COMPANY");
    await createSession(user.id, company.id, values.remember, request);
    const workspace = await getWorkspaceByCompanyId(company.id);
    return Response.json({ success: true, user: { id: user.id, firstName: user.firstName, email: user.email, emailVerified: user.emailVerified, companyId: company.id }, company: { id: company.id, name: company.name, businessType: company.businessType, companySize: company.companySize }, onboarded: workspace?.data.profile.onboarded ?? false });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Nieprawidłowe dane formularza.", code: "VALIDATION" }, { status: 400 });
    return jsonError(error, "Nie udało się zalogować. Spróbuj ponownie.");
  }
}
export async function GET() { return methodNotAllowed(); }
