export async function safeReadJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`Request failed (HTTP ${res.status}). Please try again.`);
    }
    return {} as T;
  }

  if (trimmed.startsWith('<')) {
    if (res.status === 504 || res.status === 502 || res.status === 503) {
      throw new Error(`Server timed out while processing the request (HTTP ${res.status}). Please try again.`);
    }
    throw new Error(`Unexpected server response (HTTP ${res.status}). Please refresh and try again.`);
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      res.ok
        ? 'Received an invalid response from the server.'
        : `Request failed (HTTP ${res.status}). Please try again.`,
    );
  }
}
