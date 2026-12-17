import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client";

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

/** Runs an action and keeps its message; the error text comes from the API. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function run<T>(action: () => Promise<T>, success?: string): Promise<T | undefined> {
    setBusy(true);
    setMessage(null);
    try {
      const result = await action();
      if (success) setMessage({ kind: "ok", text: success });
      return result;
    } catch (failure) {
      setMessage({ kind: "error", text: failure instanceof ApiError ? failure.message : "Thao tác thất bại." });
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, setMessage, run };
}
