import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { useOptionalUi } from "./ui/ui-provider";

/** Loads data on mount and when `key` changes; `reload` refetches after a change. */
export function useLoad<T>(load: () => Promise<T>, key: string = "") {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await load());
      setError(null);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : "Không tải được dữ liệu.");
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}

type Message = { kind: "ok" | "error"; text: string };

/**
 * Runs an action and reports how it went; the error text comes from the API. By default the
 * result is a toast. `inline` keeps it as `message` instead, for forms whose error belongs next to
 * the fields (login, PIN changes). Without a <UiProvider> it falls back to `message` too.
 */
export function useAction({ inline = false }: { inline?: boolean } = {}) {
  const ui = useOptionalUi();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  function notify(next: Message) {
    if (ui && !inline) {
      if (next.kind === "ok") ui.toast.success(next.text); else ui.toast.error(next.text);
    } else {
      setMessage(next);
    }
  }

  async function run<T>(action: () => Promise<T>, success?: string): Promise<T | undefined> {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (success) notify({ kind: "ok", text: success });
      return result;
    } catch (failure) {
      notify({ kind: "error", text: failure instanceof ApiError ? failure.message : "Thao tác thất bại." });
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, notify, run };
}
