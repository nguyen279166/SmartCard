import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, HelpCircle, Trash2 } from "lucide-react";
import { FormEvent, useState } from "react";
import type { ConfirmOptions, PromptOptions, Tone } from "./ui-provider";

const TONE_ICON = { default: HelpCircle, warning: AlertTriangle, danger: Trash2 } as const;
const TONE_BUTTON: Record<Tone, string> = { default: "button solid", warning: "button solid", danger: "button danger-solid" };

/** Yes/no question; Escape, the overlay and "Hủy" all answer no. */
export function ConfirmDialog({ options, onAnswer }: { options: ConfirmOptions; onAnswer(ok: boolean): void }) {
  const tone = options.tone ?? "default";
  const Icon = TONE_ICON[tone];
  return (
    <AlertDialog.Root open onOpenChange={(open) => { if (!open) onAnswer(false); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="modal-overlay" />
        <AlertDialog.Content className="modal">
          <div className="modal-head">
            <span className={`modal-icon ${tone}`} aria-hidden="true"><Icon /></span>
            <div>
              <AlertDialog.Title className="modal-title">{options.title}</AlertDialog.Title>
              <AlertDialog.Description className="modal-text">{options.description}</AlertDialog.Description>
            </div>
          </div>
          <div className="button-row modal-actions">
            <AlertDialog.Cancel className="button">{options.cancelLabel ?? "Hủy"}</AlertDialog.Cancel>
            <AlertDialog.Action className={TONE_BUTTON[tone]} onClick={() => onAnswer(true)}>
              {options.confirmLabel ?? "Xác nhận"}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/** Asks for one value; `validate` keeps the dialog open with the reason under the field. */
export function PromptDialog({ options, onAnswer }: { options: PromptOptions; onAnswer(value: string | null): void }) {
  const [value, setValue] = useState(options.defaultValue ?? "");
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const reason = options.validate?.(value) ?? null;
    if (reason) { setProblem(reason); return; }
    onAnswer(value);
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onAnswer(null); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="modal">
          <Dialog.Title className="modal-title">{options.title}</Dialog.Title>
          {options.description
            ? <Dialog.Description className="modal-text">{options.description}</Dialog.Description>
            : <Dialog.Description className="visually-hidden">{options.label}</Dialog.Description>}
          <form onSubmit={submit} noValidate>
            <label className="modal-field">{options.label}
              <input value={value} autoFocus inputMode={options.inputMode} aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? "prompt-problem" : undefined}
                onChange={(event) => { setValue(event.target.value); setProblem(null); }} />
            </label>
            {problem && <p id="prompt-problem" className="field-error" role="alert">{problem}</p>}
            <div className="button-row modal-actions">
              <Dialog.Close type="button" className="button">Hủy</Dialog.Close>
              <button type="submit" className="button solid">{options.confirmLabel ?? "Lưu"}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
