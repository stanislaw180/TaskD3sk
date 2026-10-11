"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { uid, type WorkspaceData, type Job, type Customer, type Worker, type JobStatus } from "@/lib/jobflow";
import { apiGet, apiPost } from "@/lib/api-client";

type Toast = { id: string; text: string; kind: "success" | "info" | "error" };
type ModalState = { type: "job" | "customer" | "worker" | "job-detail" | "customer-detail" | "worker-detail" | "help"; id?: string } | null;
interface AppUser { id: string; firstName: string; email: string; emailVerified: boolean; companyId: string; }
interface AppCompany { id: string; name: string; businessType: string | null; companySize: string | null; }
interface RegisterPayload { firstName: string; companyName: string; email: string; password: string; confirmPassword: string; }
interface RegisterResult { email: string; success: boolean; requiresVerification?: boolean; alreadyRegistered?: boolean; message?: string; }
interface AppContextValue {
  data: WorkspaceData | null; ready: boolean; loggedIn: boolean; authError: string; user: AppUser | null; company: AppCompany | null; sync: "saved" | "saving" | "error"; modal: ModalState; setModal: (m: ModalState) => void;
  login: (email: string, password: string, remember: boolean) => Promise<void>; register: (payload: RegisterPayload) => Promise<RegisterResult>; logout: () => Promise<void>;
  verifyEmail: (email: string, code: string) => Promise<void>; resendVerification: (email: string) => Promise<void>; requestPasswordReset: (email: string) => Promise<void>; resetPassword: (token: string, password: string, confirmPassword: string) => Promise<void>;
  update: (fn: (d: WorkspaceData) => WorkspaceData) => void; toast: (text: string, kind?: Toast["kind"]) => void; toasts: Toast[];
  createJob: (values: Omit<Job, "id" | "workspaceId" | "number" | "createdAt">) => string; patchJob: (id: string, patch: Partial<Job>, message?: string) => void;
  createCustomer: (values: Omit<Customer, "id" | "workspaceId" | "lastContact">) => string; createWorker: (values: Omit<Worker, "id" | "workspaceId">) => string;
}
class AuthFailure extends Error { constructor(message: string, public code?: string, public extras: Record<string, unknown> = {}) { super(message); this.name = "AuthFailure"; } }
const AppContext = createContext<AppContextValue | null>(null);

function failure(result: { error: string | null; code: string | null; data: unknown; status: number }, fallback: string) {
  return new AuthFailure(result.error || fallback, result.code || undefined, { ...(result.data as Record<string, unknown> | null), status: result.status });
}

export function JobFlowProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<WorkspaceData | null>(null); const [ready, setReady] = useState(false); const [loggedIn, setLoggedIn] = useState(false);
  const [authError, setAuthError] = useState(""); const [user, setUser] = useState<AppUser | null>(null); const [company, setCompany] = useState<AppCompany | null>(null);
  const [sync, setSync] = useState<"saved" | "saving" | "error">("saved"); const [modal, setModal] = useState<ModalState>(null); const [toasts, setToasts] = useState<Toast[]>([]);
  const dataRef = useRef<WorkspaceData | null>(null); const hydratedRef = useRef(false); const syncChain = useRef<Promise<unknown>>(Promise.resolve());
  const toast = useCallback((text: string, kind: Toast["kind"] = "success") => { const id = uid(); setToasts(t => [...t.slice(-2), { id, text, kind }]); setTimeout(() => setToasts(t => t.filter(item => item.id !== id)), 4200); }, []);
  const loadWorkspace = useCallback(async () => {
    const result = await apiGet<{ data: WorkspaceData }>("/api/workspace");
    if (result.status === 401 || result.status === 403) { setLoggedIn(false); setUser(null); setCompany(null); setData(null); dataRef.current = null; return; }
    if (!result.ok || !result.data?.data) throw failure(result, "Nie udało się pobrać danych workspace’u.");
    dataRef.current = result.data.data; hydratedRef.current = true; setData(result.data.data); setSync("saved");
  }, []);
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await apiGet<{ user: AppUser; company: AppCompany }>("/api/auth/session");
        if (!active) return;
        if (session.ok && session.data?.user) {
          setUser(session.data.user); setCompany(session.data.company); setLoggedIn(true); setAuthError("");
          await loadWorkspace();
        } else if (session.status === 401 || session.status === 403 || session.status === 404) {
          setLoggedIn(false); setUser(null); setCompany(null); setData(null); dataRef.current = null;
        } else { setAuthError(session.error || "Nie udało się potwierdzić sesji. Spróbuj ponownie."); }
      } catch { if (active) setAuthError("Nie udało się połączyć z serwerem. Spróbuj ponownie."); }
      finally { if (active) setReady(true); }
    })();
    return () => { active = false; };
  }, [loadWorkspace]);
  useEffect(() => {
    if (!loggedIn || !data) return;
    dataRef.current = data;
    if (!hydratedRef.current) { hydratedRef.current = true; setSync("saved"); return; }
    setSync("saving");
    const timer = setTimeout(() => {
      syncChain.current = syncChain.current.catch(() => undefined).then(async () => {
        try { const response = await fetch("/api/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }); setSync(response.ok ? "saved" : "error"); }
        catch { setSync("error"); }
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [data, loggedIn]);
  const login = useCallback(async (email: string, password: string, remember: boolean) => {
    const result = await apiPost<{ user: AppUser; company: AppCompany }>("/api/auth/login", { email, password, remember });
    if (!result.ok || !result.data?.user) throw failure(result, "Nie udało się zalogować.");
    // Commit the logged-in state only after the session cookie proves itself
    // by loading the workspace. Otherwise a dropped cookie would strand the
    // user on the dead "session problem" screen instead of the login form.
    setUser(result.data.user); setCompany(result.data.company); setAuthError("");
    try {
      await loadWorkspace();
    } catch (e) {
      setUser(null); setCompany(null); setData(null); dataRef.current = null;
      throw e;
    }
    if (!dataRef.current) throw failure({ error: "Zalogowano, ale przeglądarka nie zapisała sesji. Zezwól na pliki cookie dla tej witryny lub otwórz aplikację w nowej karcie.", code: "SESSION_NOT_ESTABLISHED", data: null, status: 401 }, "Nie udało się wczytać sesji.");
    setLoggedIn(true);
  }, [loadWorkspace]);
  const register = useCallback(async (payload: RegisterPayload): Promise<RegisterResult> => {
    const result = await apiPost<RegisterResult>("/api/auth/register", payload);
    if (!result.ok || !result.data?.email) throw failure(result, "Nie udało się utworzyć konta.");
    return result.data;
  }, []);
  const verifyEmail = useCallback(async (email: string, code: string) => {
    const result = await apiPost<{ user: AppUser; company: AppCompany }>("/api/auth/verify-email", { email, code });
    if (!result.ok || !result.data?.user) throw failure(result, "Nie udało się zweryfikować kodu.");
    // Same rule as login: the account is verified server-side, but the user
    // only becomes logged in once the fresh session cookie loads the workspace.
    // If the cookie was dropped, stay on the verify screen with a clear error
    // instead of landing on the dead "session problem" screen.
    setUser(result.data.user); setCompany(result.data.company); setAuthError("");
    try {
      await loadWorkspace();
    } catch (e) {
      setUser(null); setCompany(null); setData(null); dataRef.current = null;
      throw e;
    }
    if (!dataRef.current) throw failure({ error: "Kod jest poprawny i konto zostało zweryfikowane, ale przeglądarka nie zapisała sesji. Zaloguj się ponownie (zezwól na pliki cookie dla tej witryny).", code: "SESSION_NOT_ESTABLISHED", data: null, status: 401 }, "Nie udało się wczytać sesji.");
    setLoggedIn(true);
  }, [loadWorkspace]);
  const resendVerification = useCallback(async (email: string) => {
    const result = await apiPost("/api/auth/resend-code", { email });
    if (!result.ok) throw failure(result, "Nie udało się wysłać kodu.");
  }, []);
  const requestPasswordReset = useCallback(async (email: string) => {
    const result = await apiPost("/api/auth/forgot-password", { email });
    if (!result.ok) throw failure(result, "Nie udało się wysłać wiadomości.");
  }, []);
  const resetPassword = useCallback(async (token: string, password: string, confirmPassword: string) => {
    const result = await apiPost("/api/auth/reset-password", { token, password, confirmPassword });
    if (!result.ok) throw failure(result, "Nie udało się zmienić hasła.");
  }, []);
  const logout = useCallback(async () => {
    const latest = dataRef.current;
    dataRef.current = null; setData(null); setLoggedIn(false); setUser(null); setCompany(null); setModal(null); hydratedRef.current = false;
    try { await syncChain.current; } catch { /* pending save is retried below if still possible */ }
    try { if (latest) await fetch("/api/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(latest) }); } catch { /* Logout must still succeed. */ }
    try { await fetch("/api/auth/logout", { method: "POST" }); } catch { /* Cookie is cleared by the UI redirect as a fallback. */ }
    setSync("saved");
  }, []);
  const update = useCallback((fn: (d: WorkspaceData) => WorkspaceData) => { setData(current => { if (!current) return current; const next = { ...fn(current), updatedAt: new Date().toISOString() }; dataRef.current = next; return next; }); }, []);
  useEffect(() => {
    if (!loggedIn) return;
    const checkAlerts = () => {
      const current = dataRef.current;
      if (!current || !current.settings.notificationsEnabled) return;
      const notifications: WorkspaceData["notifications"] = [];
      const now = Date.now();
      for (const job of current.jobs) {
        const start = new Date(`${job.date}T${job.time}`).getTime();
        if (["Scheduled", "On the way"].includes(job.status) && start > now && start - now <= 30 * 60000) {
          const id = `start-${job.id}-${job.date}-${job.time}`;
          if (!current.notifications.some(n => n.id === id)) notifications.push({ id, workspaceId: current.id, text: `Job starts in ${Math.ceil((start - now) / 60000)} minutes`, detail: `#${job.number} · ${job.description}`, jobId: job.id, read: false, createdAt: new Date().toISOString(), type: "job" });
        }
      }
      if (notifications.length) update(d => ({ ...d, notifications: [...notifications, ...d.notifications].slice(0, 100) }));
    };
    checkAlerts();
    const timer = setInterval(checkAlerts, 60000);
    return () => clearInterval(timer);
  }, [loggedIn, data?.jobs, data?.settings.notificationsEnabled, update]);
  const createJob = useCallback((values: Omit<Job, "id" | "workspaceId" | "number" | "createdAt">) => {
    const id = uid(); update(d => { const number = Math.max(1023, ...d.jobs.map(j => j.number)) + 1; const job: Job = { ...values, id, workspaceId: d.id, number, createdAt: new Date().toISOString() }; return { ...d, jobs: [job, ...d.jobs], notifications: [{ id: uid(), workspaceId: d.id, text: `New job #${number} created`, detail: values.description, jobId: id, read: false, createdAt: new Date().toISOString(), type: "job" }, ...d.notifications] }; }); toast("Job created successfully."); return id;
  }, [update, toast]);
  const patchJob = useCallback((id: string, patch: Partial<Job>, message?: string) => {
    update(d => {
      const job = d.jobs.find(j => j.id === id); if (!job) return d;
      const completed = patch.status === "Completed" && job.status !== "Completed";
      const merged = { ...job, ...patch, id: job.id, workspaceId: d.id, ...(patch.status === "In progress" && !job.startedAt ? { startedAt: new Date().toISOString() } : {}), ...(completed ? { completedAt: new Date().toISOString(), finalPrice: patch.finalPrice ?? job.estimatedPrice } : {}) };
      return { ...d, jobs: d.jobs.map(j => j.id === id ? merged : j), workers: d.workers.map(w => w.id === merged.workerId && patch.status === "In progress" ? { ...w, status: "Working" } : w.id === merged.workerId && completed && !d.jobs.some(j => j.id !== id && j.workerId === w.id && j.status === "In progress") ? { ...w, status: "Available" } : w), notifications: completed ? [{ id: uid(), workspaceId: d.id, text: `${d.workers.find(w => w.id === merged.workerId)?.name || "Your team"} completed a job`, detail: `${merged.description} · #${merged.number}`, jobId: id, read: false, createdAt: new Date().toISOString(), type: "team" }, ...d.notifications] : d.notifications };
    }); if (message) toast(message);
  }, [update, toast]);
  const createCustomer = useCallback((values: Omit<Customer, "id" | "workspaceId" | "lastContact">) => { const id = uid(); update(d => ({ ...d, customers: [...d.customers, { ...values, id, workspaceId: d.id, lastContact: new Date().toISOString().slice(0, 10) }] })); toast("Customer added successfully."); return id; }, [update, toast]);
  const createWorker = useCallback((values: Omit<Worker, "id" | "workspaceId">) => { const id = uid(); update(d => ({ ...d, workers: [...d.workers, { ...values, id, workspaceId: d.id }] })); toast("Pracownik został dodany. Zaproszenie e-mail nie zostało wysłane — to funkcja prototypowa."); return id; }, [update, toast]);
  return <AppContext.Provider value={{ data, ready, loggedIn, authError, user, company, sync, modal, setModal, login, register, logout, verifyEmail, resendVerification, requestPasswordReset, resetPassword, update, toast, toasts, createJob, patchJob, createCustomer, createWorker }}>{children}</AppContext.Provider>;
}
export function useJobFlow() { const context = useContext(AppContext); if (!context) throw new Error("JobFlowProvider is required"); return context; }
export { AuthFailure };
export function changeStatus(patch: (id: string, values: Partial<Job>, message?: string) => void, id: string, status: JobStatus) { patch(id, { status }, `Job moved to ${status.toLowerCase()}.`); }
