/**
 * Brevo transactional email transport (server-side only).
 *
 * Contract: https://developers.brevo.com/docs/send-a-transactional-email
 *   POST {BREVO_API_URL}  (default https://api.brevo.com/v3/smtp/email)
 *   Headers: api-key, content-type: application/json, accept: application/json
 *   Body:    { sender: { name, email }, to: [{ email, name }], subject,
 *             htmlContent, textContent }
 *   Success: 201 { messageId }
 *
 * The API key is only ever used in the `api-key` request header. It is never
 * logged, returned to the browser, or written into any response payload.
 */

const BREVO_DEFAULT_URL = "https://api.brevo.com/v3/smtp/email";
const BREVO_HOST = "api.brevo.com";

/**
 * Resolves the full transactional-email endpoint.
 *
 * `BREVO_API_URL` may legitimately be configured either as the complete
 * endpoint (`https://api.brevo.com/v3/smtp/email`) or as Brevo's API base
 * (`https://api.brevo.com/v3`). Sending to a bare base URL makes Brevo answer
 * `404 {"code":"not_found","message":"Invalid route/ method passed"}`, so the
 * path is always normalised to the real endpoint and never duplicated.
 */
export function resolveBrevoEndpoint(raw: string | undefined): string {
  const value = (raw ?? "").trim().replace(/\/+$/, "");
  if (!value) return BREVO_DEFAULT_URL;
  if (/\/smtp\/email$/i.test(value)) return value;
  // Brevo's API is versioned; a bare host would otherwise miss the /v3 prefix.
  try {
    const url = new URL(value);
    if (url.host === BREVO_HOST && !/\/v3(\/|$)/i.test(url.pathname)) return `${value}/v3/smtp/email`;
  } catch {
    return BREVO_DEFAULT_URL;
  }
  return `${value}/smtp/email`;
}

/** Guards against pointing the mail transport at the app's own origin. */
function isOwnApplicationUrl(endpoint: string): boolean {
  const appBase = process.env.APP_BASE_URL?.trim();
  if (!appBase) return false;
  try {
    const appUrl = new URL(appBase);
    const mailUrl = new URL(endpoint);
    return appUrl.host === mailUrl.host;
  } catch {
    return false;
  }
}

export interface SendEmailInput {
  to: string;
  toName?: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendEmailResult {
  /** Brevo messageId. Proves the API accepted the message, not that it was delivered. */
  messageId: string;
}

export class EmailDeliveryError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly providerCode?: string,
  ) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export interface BrevoConfig {
  apiUrl: string;
  apiKey: string;
  senderName: string;
  senderEmail: string;
}

/** Accepts either "Name <addr@host>" or a bare "addr@host". */
export function parseSender(raw: string): { name?: string; email: string } {
  const value = raw.trim();
  const match = value.match(/^(.*)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, "");
    return { name: name || undefined, email: match[2].trim() };
  }
  return { email: value };
}

export function getBrevoConfig(): BrevoConfig {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const from = process.env.BREVO_FROM_EMAIL?.trim();
  if (!apiKey) {
    throw new EmailDeliveryError("BREVO_API_KEY is not configured on the server.", 503, "BREVO_API_KEY_MISSING");
  }
  if (!from) {
    throw new EmailDeliveryError("BREVO_FROM_EMAIL is not configured on the server.", 503, "BREVO_FROM_EMAIL_MISSING");
  }
  const sender = parseSender(from);
  if (!sender.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender.email)) {
    throw new EmailDeliveryError("BREVO_FROM_EMAIL is not a valid email address.", 503, "BREVO_FROM_EMAIL_INVALID");
  }
  const apiUrl = resolveBrevoEndpoint(process.env.BREVO_API_URL);
  if (!/^https?:\/\//i.test(apiUrl)) {
    throw new EmailDeliveryError("BREVO_API_URL must be an absolute http(s) URL.", 503, "BREVO_API_URL_INVALID");
  }
  if (isOwnApplicationUrl(apiUrl)) {
    throw new EmailDeliveryError("BREVO_API_URL must not point at the TaskDesk application itself.", 503, "BREVO_API_URL_INVALID");
  }
  return {
    apiUrl,
    apiKey,
    senderName: process.env.BREVO_FROM_NAME?.trim() || sender.name || "TaskDesk",
    senderEmail: sender.email,
  };
}

function redact(message: string, apiKey: string): string {
  return message.split(apiKey).join("[REDACTED]").slice(0, 600);
}

/**
 * Sends one transactional email through Brevo.
 *
 * The returned messageId means "Brevo accepted the request". It does NOT mean
 * the message was delivered; delivery/bounce state is only visible in Brevo's
 * transactional logs, so callers must not claim delivery.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const config = getBrevoConfig();
  const payload = {
    sender: { name: config.senderName, email: config.senderEmail },
    to: [{ email: input.to, ...(input.toName ? { name: input.toName } : {}) }],
    subject: input.subject,
    htmlContent: input.html,
    textContent: input.text,
  };

  console.info(`[AUTH] Brevo request started (toDomain=${input.to.split("@").at(-1)?.toLowerCase()}, senderDomain=${config.senderEmail.split("@").at(-1)?.toLowerCase()}, apiUrl=${config.apiUrl}).`);

  let response: Response;
  try {
    response = await fetch(config.apiUrl, {
      method: "POST",
      headers: {
        "api-key": config.apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
  } catch (networkError) {
    const message = networkError instanceof Error ? networkError.message : "Unknown network error";
    console.error(`[AUTH] Brevo API error: network failure: ${message}`);
    throw new EmailDeliveryError("Nie udało się połączyć z usługą wysyłki e-mail.", 502, "BREVO_NETWORK_ERROR");
  }

  const raw = await response.text();
  let parsed: Record<string, unknown> = {};
  if (raw.trim()) {
    try { parsed = JSON.parse(raw) as Record<string, unknown>; }
    catch { parsed = {}; }
  }

  if (!response.ok) {
    const providerMessage =
      (typeof parsed.message === "string" && parsed.message) ||
      (typeof parsed.error === "string" && parsed.error) ||
      raw.slice(0, 300) ||
      `Brevo rejected the request with HTTP ${response.status}.`;
    const code = typeof parsed.code === "string" ? parsed.code : undefined;
    console.error(`[AUTH] Brevo API response: ${JSON.stringify({ status: response.status, code: code ?? "unknown", message: redact(providerMessage, config.apiKey) })}`);
    throw new EmailDeliveryError(redact(providerMessage, config.apiKey), response.status, code);
  }

  const messageId =
    (typeof parsed.messageId === "string" && parsed.messageId) ||
    (Array.isArray(parsed.messageIds) && typeof parsed.messageIds[0] === "string" && parsed.messageIds[0]) ||
    "";
  console.info(`[AUTH] Brevo API response: ${JSON.stringify({ status: response.status, messageId: messageId || "missing" })}`);
  if (!messageId) {
    console.error("[AUTH] Brevo returned success without a messageId.");
    throw new EmailDeliveryError("Brevo accepted the request but returned no messageId.", 502, "BREVO_EMPTY_RESPONSE");
  }
  return { messageId };
}
