/**
 * Minimal privacy helpers (standalone copy until @tdl/brain-core is available).
 * Reject shared-page content that looks like net profit or credentials.
 */

const NET_PROFIT_PATTERNS = [
  /\bnet\s+profit\b/i,
  /\bprofit\s*(margin|after\s*tax|before\s*tax)\b/i,
  /\b(ebitda|net\s+income)\b/i,
  /\bgross\s+margin\s*[:$]/d/i,
];

const CREDENTIAL_PATTERNS = [
  /\b(password|passwd|pwd)\s*[:=]\s*\S+/i,
  /\b(api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*\S+/i,
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/i,
  /\b(sk|pk)[-_]live[-_][A-Za-z0-9]+/i,
  /\bAKIA[0-9A-Z]{16}\b/,
];

/**
 * @param {string} text
 * @returns {{ ok: true } | { ok: false, reasons: string[] }}
 */
export function checkSharedPagePrivacy(text) {
  const reasons = [];
  const body = String(text ?? "");

  for (const re of NET_PROFIT_PATTERNS) {
    if (re.test(body)) {
      reasons.push(`net-profit pattern: ${re.source}`);
      break;
    }
  }
  for (const re of CREDENTIAL_PATTERNS) {
    if (re.test(body)) {
      reasons.push(`credential pattern: ${re.source}`);
      break;
    }
  }

  if (reasons.length) return { ok: false, reasons };
  return { ok: true };
}

/**
 * Strip obvious credential-looking lines from memory text (best-effort).
 * @param {string} text
 */
export function redactCredentials(text) {
  return String(text ?? "")
    .split("\n")
    .map((line) => {
      for (const re of CREDENTIAL_PATTERNS) {
        if (re.test(line)) return "[redacted credential line]";
      }
      return line;
    })
    .join("\n");
}
