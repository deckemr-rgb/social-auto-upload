/** Error dari API platform, menyimpan status HTTP & body untuk debugging. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown,
    /** true kalau layak dicoba ulang (rate limit / server error) */
    public retryable = status === 429 || status >= 500,
  ) {
    super(message);
  }
}

/** fetch + parse JSON + lempar ApiError kalau status bukan 2xx. */
export async function requestJson<T = any>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    /* biarkan sebagai teks */
  }
  if (!res.ok) throw new ApiError(`HTTP ${res.status} ${url}`, res.status, body);
  return body as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polling sampai `check` mengembalikan nilai non-null, atau timeout. */
export async function pollUntil<T>(
  check: () => Promise<T | null>,
  { intervalMs = 5000, timeoutMs = 5 * 60_000 } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== null) return result;
    await sleep(intervalMs);
  }
  throw new Error("Timeout menunggu proses media di platform");
}
