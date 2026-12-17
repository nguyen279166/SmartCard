/** Error from the API: `message` is Vietnamese and safe to show; `code` is stable for logic. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Fired when the server says the session is gone, so the app can return to the login page. */
export const SESSION_EXPIRED_EVENT = "lab:session-expired";

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "NETWORK", "Không kết nối được máy chủ. Kiểm tra ./project up đã chạy chưa.");
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return data as T;
  const error = new ApiError(response.status, data?.code ?? "ERROR", data?.message ?? "Có lỗi xảy ra.");
  if (response.status === 401 && !path.endsWith("/login")) window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  throw error;
}

export const get = <T>(path: string) => api<T>("GET", path);
export const post = <T>(path: string, body: unknown = {}) => api<T>("POST", path, body);
export const patch = <T>(path: string, body: unknown) => api<T>("PATCH", path, body);
export const put = <T>(path: string, body: unknown) => api<T>("PUT", path, body);
export const del = <T>(path: string) => api<T>("DELETE", path);

export function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}
