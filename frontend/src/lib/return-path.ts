// Back to the Claude consent page after signing in (docs/MCP_SERVER.md 9). Only that one page can be returned to, so
// this can never send someone to an address taken from a link. Kept in sessionStorage: it survives the Microsoft
// sign-in round trip in the same tab.

export const CONSENT_PATH = "/oauth/consent";
const KEY = "crm-return-path";
const VALID_MS = 10 * 60_000; // as long as the consent request itself

/** Call before leaving for /login: remembers the current page when it is the consent page. */
export function rememberReturnPath() {
  if (window.location.pathname !== CONSENT_PATH) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ search: window.location.search, at: Date.now() }));
  } catch {
    // Storage blocked: the user lands on Home and connects again from Claude.
  }
}

/** The page to open after signing in, once; null = the usual home page. */
export function takeReturnPath(): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!raw) return null;
    const { search, at } = JSON.parse(raw) as { search?: unknown; at?: unknown };
    if (typeof search !== "string" || typeof at !== "number" || Date.now() - at > VALID_MS) return null;
    return CONSENT_PATH + search;
  } catch {
    return null;
  }
}
