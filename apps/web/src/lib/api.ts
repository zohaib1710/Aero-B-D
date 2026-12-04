export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: { field: string; message: string }[] = [],
    public requestId?: string,
  ) {
    super(message);
  }
}
let csrfRequest: Promise<string> | undefined;
export async function csrf() {
  csrfRequest ??= fetch('/api/v1/auth/csrf', { credentials: 'same-origin' })
    .then(async (r) => {
      if (!r.ok) throw new Error('Could not connect securely. Refresh the page and try again.');
      return (await r.json()).token as string;
    })
    .catch((e) => {
      csrfRequest = undefined;
      throw e;
    });
  return csrfRequest;
}
export function clearCsrf() {
  csrfRequest = undefined;
}
export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal; key?: string } = {},
): Promise<T> {
  const method = options.method || 'GET';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrf();
  if (options.key) headers['Idempotency-Key'] = options.key;
  const response = await fetch('/api/v1' + path, {
    method,
    headers,
    credentials: 'same-origin',
    signal: options.signal,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  }).catch((e: Error) => {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the system. Check your internet connection.');
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 403 && data?.error?.code === 'CSRF_FAILED') csrfRequest = undefined;
    if (
      (response.status === 401 && !path.startsWith('/auth/')) ||
      data?.error?.code === 'ACCOUNT_DISABLED'
    )
      window.dispatchEvent(new Event('aero:unauthorized'));
    throw new ApiError(
      response.status,
      data?.error?.code || 'REQUEST_FAILED',
      data?.error?.message || 'Something went wrong. Please try again.',
      data?.error?.details,
      data?.error?.requestId,
    );
  }
  return data as T;
}
export function params(values: Record<string, unknown>) {
  return new URLSearchParams(
    Object.entries(values)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
}
