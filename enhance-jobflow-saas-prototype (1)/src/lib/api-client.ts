"use client";

export interface ApiResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
  code: string | null;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code: string | null, public readonly data: Record<string, unknown> | null) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Single place where the browser talks to the auth API.
 * The body is read exactly once as text, so an HTML/empty response can never
 * surface as a confusing "invalid JSON" failure without diagnostics.
 */
export async function apiRequest<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init, headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers || {}) } });
  } catch (networkError) {
    const message = networkError instanceof Error ? networkError.message : "Network error";
    console.error(`[AUTH] Request to ${path} failed before a response was received: ${message}`);
    return { ok: false, status: 0, data: null, error: "Nie udało się połączyć z serwerem. Sprawdź połączenie i spróbuj ponownie.", code: "NETWORK_ERROR" };
  }

  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();
  const looksJson = contentType.toLowerCase().includes("application/json");

  if (!looksJson) {
    const preview = raw.slice(0, 120).replace(/\s+/g, " ").trim();
    console.error(`[AUTH] ${path} returned non-JSON (status ${response.status}, content-type "${contentType || "none"}", finalUrl ${response.url}, redirected ${response.redirected}): ${preview}`);
    return { ok: false, status: response.status, data: null, code: "NON_JSON_RESPONSE", error: `Serwer zwrócił nieoczekiwaną odpowiedź z ${path} (HTTP ${response.status}${response.redirected ? ", po przekierowaniu" : ""}). Sprawdź logi serwera.` };
  }

  let parsed: Record<string, unknown> | null = null;
  if (raw.trim()) {
    try { parsed = JSON.parse(raw) as Record<string, unknown>; }
    catch {
      console.error(`[AUTH] ${path} returned malformed JSON (status ${response.status}).`);
      return { ok: false, status: response.status, data: null, code: "MALFORMED_JSON", error: `Serwer zwrócił uszkodzoną odpowiedź JSON z ${path} (HTTP ${response.status}).` };
    }
  }

  const error = typeof parsed?.error === "string" ? parsed.error : null;
  const providerError = typeof parsed?.providerError === "string" ? parsed.providerError : null;
  const code = typeof parsed?.code === "string" ? parsed.code : null;
  const succeeded = response.ok && parsed?.success !== false;
  return {
    ok: succeeded,
    status: response.status,
    data: (parsed as T) ?? null,
    code,
    error: succeeded ? null : [error || `Żądanie nie powiodło się (HTTP ${response.status}).`, providerError].filter(Boolean).join(" "),
  };
}

export async function apiPost<T = Record<string, unknown>>(path: string, body?: unknown): Promise<ApiResult<T>> {
  return apiRequest<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

export async function apiGet<T = Record<string, unknown>>(path: string): Promise<ApiResult<T>> {
  return apiRequest<T>(path, { method: "GET" });
}

export function toApiError(result: ApiResult<unknown>): ApiError {
  return new ApiError(result.error || "Wystąpił nieoczekiwany błąd.", result.status, result.code, (result.data as Record<string, unknown> | null) ?? null);
}
