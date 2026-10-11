"use client";
import { Children, cloneElement, isValidElement, useEffect, useId, useRef, type ReactNode, type ButtonHTMLAttributes } from "react";
import { ArrowRight, Check, CheckCircle2, ChevronRight, Loader2, X, type LucideIcon } from "lucide-react";
import { initials, statusClass, type Worker } from "@/lib/jobflow";

export function Logo({ light = false, small = false }: { light?: boolean; small?: boolean }) { return <div className={`brand ${light ? "brand-light" : ""} ${small ? "brand-small" : ""}`}><span className="brand-mark"><svg width="24" height="26" viewBox="0 0 24 26" fill="none" aria-hidden="true"><path d="M4 4h15v6H9v7c0 4-2 6-6 6v-6c1 0 1-.5 1-1V4Z" fill="currentColor"/><path d="M12 13h7v5h-7z" fill="currentColor"/></svg></span><span>JobFlow<span className="brand-dot">.</span></span></div>; }
export function Button({ children, icon: Icon, variant = "primary", loading, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; variant?: "primary" | "secondary" | "ghost" | "danger"; loading?: boolean }) { return <button {...props} disabled={props.disabled || loading} className={`btn btn-${variant} ${className}`}>{loading ? <Loader2 size={17} className="spin"/> : Icon ? <Icon size={17}/> : null}{children}</button>; }
export function IconButton({ icon: Icon, label, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) { return <button {...props} aria-label={label} title={label} className={`icon-button ${className}`}><Icon size={19}/></button>; }
export function Avatar({ name, color = "mint", picture, size = "normal" }: { name: string; color?: string; picture?: string; size?: "tiny" | "small" | "normal" | "large" }) { return <span className={`avatar avatar-${color} avatar-${size}`}>{picture ? <img src={picture} alt={name}/> : initials(name)}</span>; }
export function WorkerAvatar({ worker, size = "small" }: { worker?: Worker; size?: "tiny" | "small" | "normal" | "large" }) { return <Avatar name={worker?.name || "Unassigned"} picture={worker?.picture} color={worker?.color || "gray"} size={size}/>; }
export function Badge({ status, dot = true }: { status: string; dot?: boolean }) { return <span className={`badge badge-${statusClass(status)}`}>{dot && <span className="status-dot"/>}{status}</span>; }
export function PriorityBadge({ priority }: { priority: string }) { return <span className={`priority priority-${priority.toLowerCase()}`}><span className="priority-bars"><i/><i/><i/></span>{priority}</span>; }
export function PageHeader({ title, subtitle, action, eyebrow }: { title: string; subtitle: string; action?: ReactNode; eyebrow?: string }) { return <div className="page-heading"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1><p>{subtitle}</p></div>{action && <div className="page-actions">{action}</div>}</div>; }
export function EmptyState({ icon: Icon, title, description, action, label }: { icon: LucideIcon; title: string; description: string; action?: () => void; label?: string }) { return <div className="empty-state"><div className="empty-icon"><Icon size={29}/></div><h3>{title}</h3><p>{description}</p>{action && <Button onClick={action} icon={ArrowRight}>{label || "Get started"}</Button>}</div>; }
export function Modal({ title, subtitle, children, onClose, wide = false }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; const previousOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; const timer = setTimeout(() => { const content = ref.current; if (!content) return; (content.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea") || content.querySelector<HTMLElement>("button"))?.focus(); }, 50); const handler = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); if (e.key === "Tab" && ref.current) { const items = Array.from(ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')).filter(el => el.offsetParent !== null); const first = items[0]; const last = items.at(-1); if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } }; window.addEventListener("keydown", handler); return () => { clearTimeout(timer); document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", handler); previous?.focus(); }; }, []);
  return <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}><div className={`modal ${wide ? "modal-wide" : ""}`} ref={ref} role="dialog" aria-modal="true" aria-label={title}><header className="modal-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><IconButton icon={X} label="Close dialog" onClick={onClose}/></header>{children}</div></div>;
}
export function Field({ label, children, hint, span = false }: { label: string; children: ReactNode; hint?: string; span?: boolean }) {
  const labelId = useId();
  function labelControls(nodes: ReactNode): ReactNode {
    return Children.map(nodes, child => {
      if (!isValidElement<{ children?: ReactNode; "aria-labelledby"?: string }>(child)) return child;
      if (typeof child.type === "string" && ["input", "select", "textarea"].includes(child.type)) return cloneElement(child, { "aria-labelledby": labelId });
      if (child.props.children) return cloneElement(child, { children: labelControls(child.props.children) });
      return child;
    });
  }
  return <label className={`field ${span ? "field-span" : ""}`}><span className="field-label" id={labelId}>{label}</span>{labelControls(children)}{hint && <span className="field-hint">{hint}</span>}</label>;
}
export function PanelHeader({ title, subtitle, action, icon: Icon }: { title: string; subtitle?: string; action?: ReactNode; icon?: LucideIcon }) { return <div className="panel-header"><div><h2>{Icon && <Icon size={17}/>} {title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>; }
export function TextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) { return <button className="text-link" onClick={onClick}>{children}<ChevronRight size={15}/></button>; }
export function Segmented({ values, value, onChange }: { values: string[]; value: string; onChange: (v: string) => void }) { return <div className="segmented">{values.map(v => <button key={v} className={v === value ? "selected" : ""} onClick={() => onChange(v)}>{v}</button>)}</div>; }
export function SuccessMark() { return <div className="success-mark"><Check size={30}/></div>; }
export function Toasts({ items }: { items: { id: string; text: string; kind: string }[] }) { return <div className="toast-container" aria-live="polite">{items.map(item => <div key={item.id} className={`toast toast-${item.kind}`}><CheckCircle2 size={19}/><span>{item.text}</span></div>)}</div>; }
export function Skeleton() { return <div className="loading-screen"><Logo/><div className="skeleton-grid">{Array.from({ length: 6 }, (_, i) => <div className="skeleton" key={i}/>)}</div><p>Getting your workspace ready…</p></div>; }
