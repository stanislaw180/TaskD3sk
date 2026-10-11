import { EmailDeliveryError, sendEmail, type SendEmailResult } from "./brevo";

export { EmailDeliveryError };
export type EmailResult = SendEmailResult;

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

function brandEmail({ title, intro, contentHtml, footer }: { title: string; intro: string; contentHtml: string; footer: string }) {
  return `<!doctype html><html><body style="margin:0;background:#f7f8fa;font-family:Arial,sans-serif;color:#26313a;"><div style="max-width:560px;margin:32px auto;padding:32px 28px;background:#ffffff;border:1px solid #e8ece7;border-radius:16px;"><div style="margin-bottom:28px;font-size:20px;font-weight:700;letter-spacing:-.6px;">TaskDesk<span style="color:#185d49;">.</span></div><h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;">${escapeHtml(title)}</h1><p style="margin:0 0 24px;font-size:15px;line-height:1.7;color:#687780;">${escapeHtml(intro)}</p>${contentHtml}<div style="margin-top:32px;padding-top:20px;border-top:1px solid #eef1ee;font-size:12px;line-height:1.7;color:#98a4a1;">${escapeHtml(footer)}</div></div></body></html>`;
}

/** Verification code email. The code is only ever delivered through Brevo. */
export async function sendVerificationEmail({ to, firstName, code, expiresMinutes }: { to: string; firstName: string; code: string; expiresMinutes: number }): Promise<SendEmailResult> {
  const title = "Twój kod weryfikacyjny TaskDesk";
  const intro = `Cześć ${firstName}! Dokończ tworzenie konta, wpisując ten kod w TaskDesk.`;
  const content = `<div style="padding:18px;background:#f4f8f3;border:1px solid #e2ecdf;border-radius:10px;text-align:center;"><div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#185d49;">${escapeHtml(code)}</div><div style="margin-top:8px;font-size:14px;color:#687780;">Kod jest ważny przez ${expiresMinutes} minut.</div></div><p style="margin-top:20px;font-size:14px;line-height:1.7;color:#687780;">Jeśli nie tworzyłeś konta TaskDesk, możesz zignorować tę wiadomość.</p>`;
  const text = `TaskDesk\n\nCześć ${firstName}!\n\nTwój kod weryfikacyjny: ${code}\nKod jest ważny przez ${expiresMinutes} minut.\n\nJeśli nie tworzyłeś konta TaskDesk, zignoruj tę wiadomość.`;
  return sendEmail({ to, toName: firstName, subject: "Twój kod weryfikacyjny | TaskDesk", html: brandEmail({ title, intro, contentHtml: content, footer: "TaskDesk — porządek w pracy terenowej." }), text });
}

/** One-time password reset link email. */
export async function sendPasswordResetEmail({ to, firstName, resetUrl, expiresMinutes }: { to: string; firstName: string; resetUrl: string; expiresMinutes: number }): Promise<SendEmailResult> {
  const title = "Resetowanie hasła";
  const intro = `Cześć ${firstName}! Otrzymaliśmy prośbę o zmianę hasła do Twojego konta TaskDesk.`;
  const content = `<div style="text-align:center;margin:28px 0;"><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:14px 24px;border-radius:8px;background:#185d49;color:#ffffff;text-decoration:none;font-weight:600;">Ustaw nowe hasło</a></div><p style="margin:0;font-size:14px;line-height:1.7;color:#687780;">Link jest ważny przez ${expiresMinutes} minut i może zostać użyty tylko raz. Jeśli nie prosiłeś o reset hasła, zignoruj tę wiadomość — Twoje hasło pozostanie bez zmian.</p>`;
  const text = `${title}\n\nCześć ${firstName}!\n\nUstaw nowe hasło tutaj: ${resetUrl}\n\nLink jest ważny przez ${expiresMinutes} minut i działa tylko raz. Jeśli nie prosiłeś o reset hasła, zignoruj tę wiadomość.`;
  return sendEmail({ to, toName: firstName, subject: "Resetowanie hasła | TaskDesk", html: brandEmail({ title, intro, contentHtml: content, footer: "TaskDesk — bezpieczeństwo Twojego workspace’u." }), text });
}
