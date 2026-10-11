import { z } from "zod";
import { AuthError, consumePasswordResetToken, isPasswordPolicyValid, jsonError, methodNotAllowed, rateLimit, sameOrigin, updatePassword } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const schema = z.object({ token: z.string().trim().min(20, "Nieprawidłowy link resetujący."), password: z.string().min(8, "Hasło musi mieć co najmniej 8 znaków.").max(72, "Hasło może mieć maksymalnie 72 znaki."), confirmPassword: z.string() }).refine(values => values.password === values.confirmPassword, { message: "Hasła muszą być identyczne.", path: ["confirmPassword"] });

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) throw new AuthError("Nieprawidłowe żądanie.", 403, "BAD_ORIGIN");
    await rateLimit({ request, action: "reset:ip", limit: 30, windowSeconds: 3600 });
    let body: unknown;
    try { body = await request.json(); } catch { throw new AuthError("Nieprawidłowe dane formularza.", 400, "INVALID_BODY"); }
    const values = schema.parse(body);
    if (!isPasswordPolicyValid(values.password)) throw new AuthError("Hasło musi mieć od 8 do 72 znaków.", 400, "WEAK_PASSWORD");
    const userId = await consumePasswordResetToken(values.token);
    await updatePassword(userId, values.password);
    return Response.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message || "Nieprawidłowe dane formularza.", code: "VALIDATION" }, { status: 400 });
    return jsonError(error, "Nie udało się zmienić hasła. Spróbuj ponownie.");
  }
}
export async function GET() { return methodNotAllowed(); }
