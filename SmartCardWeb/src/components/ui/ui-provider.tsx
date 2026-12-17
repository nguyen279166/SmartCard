import * as Toast from "@radix-ui/react-toast";
import { CheckCircle2, TriangleAlert, X, XCircle } from "lucide-react";
import { createContext, ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ConfirmDialog, PromptDialog } from "./ui-dialogs";

export type Tone = "default" | "warning" | "danger";

export interface ConfirmOptions {
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: Tone;
}

export interface PromptOptions {
  title: string;
  description?: ReactNode;
  label: string;
  defaultValue?: string;
  confirmLabel?: string;
  inputMode?: "text" | "numeric";
  /** Returns why the value is not acceptable, or null to accept it. */
  validate?(value: string): string | null;
}

/** App-wide toasts and modals, used instead of the browser's alert / confirm / prompt. */
export interface Ui {
  toast: { success(text: string): void; error(text: string): void; warning(text: string): void };
  confirm(options: ConfirmOptions): Promise<boolean>;
  prompt(options: PromptOptions): Promise<string | null>;
}

type ToastKind = "success" | "error" | "warning";
interface ToastItem { id: number; kind: ToastKind; text: string }
type Pending =
  | { type: "confirm"; options: ConfirmOptions; resolve(ok: boolean): void }
  | { type: "prompt"; options: PromptOptions; resolve(value: string | null): void };

const TOAST_ICON = { success: CheckCircle2, error: XCircle, warning: TriangleAlert } as const;
// Errors and warnings stay longer: they usually ask the reader to do something.
const TOAST_MS: Record<ToastKind, number> = { success: 4000, error: 7000, warning: 7000 };

const UiContext = createContext<Ui | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const nextId = useRef(1);

  const push = useCallback((kind: ToastKind, text: string) => {
    setToasts((list) => [...list.slice(-3), { id: nextId.current++, kind, text }]);
  }, []);
  const dismiss = (id: number) => setToasts((list) => list.filter((toast) => toast.id !== id));

  const ui = useMemo<Ui>(() => ({
    toast: {
      success: (text) => push("success", text),
      error: (text) => push("error", text),
      warning: (text) => push("warning", text),
    },
    confirm: (options) => new Promise((resolve) => setPending({ type: "confirm", options, resolve })),
    prompt: (options) => new Promise((resolve) => setPending({ type: "prompt", options, resolve })),
  }), [push]);

  function answer<T>(resolve: (value: T) => void, value: T) {
    setPending(null);
    resolve(value);
  }

  return (
    <UiContext.Provider value={ui}>
      <Toast.Provider swipeDirection="right" label="Thông báo">
        {children}
        {toasts.map((toast) => {
          const Icon = TOAST_ICON[toast.kind];
          return (
            <Toast.Root key={toast.id} className={`toast ${toast.kind}`} duration={TOAST_MS[toast.kind]}
              type={toast.kind === "success" ? "background" : "foreground"}
              onOpenChange={(open) => { if (!open) dismiss(toast.id); }}>
              <Icon className="toast-icon" aria-hidden="true" />
              <Toast.Description className="toast-text">{toast.text}</Toast.Description>
              <Toast.Close className="toast-close" aria-label="Đóng thông báo"><X aria-hidden="true" /></Toast.Close>
            </Toast.Root>
          );
        })}
        <Toast.Viewport className="toast-viewport" />
      </Toast.Provider>
      {pending?.type === "confirm" && <ConfirmDialog options={pending.options} onAnswer={(ok) => answer(pending.resolve, ok)} />}
      {pending?.type === "prompt" && <PromptDialog options={pending.options} onAnswer={(value) => answer(pending.resolve, value)} />}
    </UiContext.Provider>
  );
}

/** For hooks that also work outside the provider (tests rendering one page). */
export function useOptionalUi(): Ui | null {
  return useContext(UiContext);
}

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi must be used inside <UiProvider>");
  return ui;
}
