/**
 * `retry`: nobody knows if it was saved; the same request may work later and is
 * safe to send again. `body`: what the server answered, if it did. `isUnclear`:
 * it looks like the end of the session, but did not come from the sign-in page.
 */
export type Saved<T> =
  | { ok: true; value: T }
  | { ok: false; retry: boolean; message: string; body?: unknown; isUnclear?: true }

const TIMEOUT_MS = 15_000

async function send<T>(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  timeoutMs: number
): Promise<Saved<T>> {
  let response: Response
  let body: unknown = null

  try {
    // On a bad connection a request can hang for minutes instead of failing.
    const timeout = AbortSignal.timeout(timeoutMs)
    response = await fetcher(url, { ...init, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout })
    if (response.headers.get('content-type')?.includes('application/json')) body = await response.json()
  } catch {
    return { ok: false, retry: true, message: 'Sin conexión' }
  }

  // When the session ends the proxy answers with the login page, and fetch
  // follows the redirect: a 200 that saved nothing.
  const isSignIn = response.status === 401 || response.redirected
  if (isSignIn || (response.ok && body === null)) {
    return {
      ok: false,
      retry: false,
      message: 'Tu sesión terminó. Inicia sesión y vuelve a intentar.',
      ...(!isSignIn && { isUnclear: true }),
    }
  }

  if (response.ok) return { ok: true, value: body as T }

  return {
    ok: false,
    retry: response.status >= 500,
    message: (body as { error?: string } | null)?.error ?? 'El servidor no respondió',
    body,
  }
}

export const sendJson = <T>(
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown,
  fetcher: typeof fetch = fetch,
  timeoutMs = TIMEOUT_MS
) =>
  send<T>(
    url,
    { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    fetcher,
    timeoutMs
  )

export const postJson = <T>(url: string, body: unknown, fetcher?: typeof fetch, timeoutMs?: number) =>
  sendJson<T>('POST', url, body, fetcher, timeoutMs)

/** A file as the whole body. `signal` cancels it: what it answers then means nothing. */
export const sendFile = <T>(
  url: string,
  file: ArrayBuffer,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 60_000
) =>
  send<T>(
    url,
    { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal },
    fetcher,
    timeoutMs
  )

export const getJson = <T>(url: string, fetcher: typeof fetch = fetch, timeoutMs = TIMEOUT_MS) =>
  send<T>(url, {}, fetcher, timeoutMs)
