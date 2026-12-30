/** Command Code routes a conversation to one replica by this header. */
export const COMMAND_CODE_SESSION_HEADER = 'CommandCode-Session-Id';

const COMMAND_CODE_HOST = 'commandcode.ai';

/**
 * Exact host or a subdomain of Command Code. A substring test would accept
 * `notcommandcode.ai` and `commandcode.ai.evil.example`, so the parsed hostname
 * has to end on a dot-separated label.
 */
export function isCommandCodeApiUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const hostname = url.hostname.toLowerCase();
    return hostname === COMMAND_CODE_HOST || hostname.endsWith(`.${COMMAND_CODE_HOST}`);
  } catch {
    return false;
  }
}

/**
 * Command Code reads the conversation identity from `CommandCode-Session-Id` on
 * every wire protocol it serves, so the header is attached regardless of prompt
 * cache settings. Runtime identity wins case-insensitively over a stale, static
 * config header; a request without a conversation sends none.
 */
export function withCommandCodeSessionHeaders(
  baseUrl: string | undefined,
  headers?: Readonly<Record<string, string>>,
  sessionId?: string,
): Record<string, string> | undefined {
  const identity = sessionId?.trim();
  if (!identity || !isCommandCodeApiUrl(baseUrl)) return headers ? { ...headers } : undefined;

  const merged = new Map<string, { name: string; value: string }>();
  for (const [name, value] of Object.entries(headers ?? {})) {
    merged.set(name.toLowerCase(), { name, value });
  }
  merged.set(COMMAND_CODE_SESSION_HEADER.toLowerCase(), {
    name: COMMAND_CODE_SESSION_HEADER,
    value: identity,
  });
  return Object.fromEntries([...merged.values()].map(({ name, value }) => [name, value]));
}
