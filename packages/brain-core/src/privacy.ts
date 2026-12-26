import type { PrivacyFinding } from "./types.js";

/** Greg-only page ids that must never be shared. */
const GREG_ONLY_PAGE_PATTERNS = [
  /money-full-GREG-ONLY/i,
  /GREG-ONLY/i,
  /^money-full$/i,
  /private-finance/i,
  /net-profit-detail/i,
];

const NET_PROFIT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bnet\s+profit\b/i, label: "net profit" },
  { re: /\bnet\s+income\b/i, label: "net income" },
  { re: /\bprofit\s+(?:margin|after\s+tax)\b/i, label: "profit metric" },
  { re: /\b(?:ebitda|gross\s+margin)\b/i, label: "financial metric" },
];

const SSN_PATTERN = /\b(?:\d{3}-\d{2}-\d{4}|\d{9})\b/g;

const CREDENTIAL_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:api[_-]?key|apikey)\s*[:=]\s*["']?[A-Za-z0-9_\-]{16,}["']?/gi, label: "api key" },
  { re: /\b(?:secret|access[_-]?token|auth[_-]?token|bearer)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{16,}["']?/gi, label: "token/secret" },
  { re: /\b(?:sk|pk|rk)[_-][A-Za-z0-9]{16,}\b/g, label: "api key token" },
  { re: /\bghp_[A-Za-z0-9]{20,}\b/g, label: "github token" },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, label: "slack token" },
];

/** Full account numbers (8+ digits). Last-4 forms like ****1234 or ending in 1234 alone are OK. */
const BANK_ACCOUNT_PATTERN =
  /\b(?:account|acct|routing|aba)\s*(?:#|number|no\.?)?\s*[:=]?\s*(?:\d[\d\s-]{6,}\d)\b/gi;

const PASSWORD_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bpassword\s*[:=]\s*\S+/gi, label: "password" },
  { re: /\bpwd\s*[:=]\s*\S+/gi, label: "password" },
  { re: /\bpasswd\s*[:=]\s*\S+/gi, label: "password" },
];

function pushMatches(
  findings: PrivacyFinding[],
  text: string,
  re: RegExp,
  rule: string,
  severity: PrivacyFinding["severity"],
  message: string,
): void {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  const global = new RegExp(re.source, flags);
  let match: RegExpExecArray | null;
  while ((match = global.exec(text)) !== null) {
    findings.push({
      rule,
      severity,
      message,
      match: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
}

/**
 * Scan free text for privacy-sensitive content.
 * Returns findings for net-profit phrases, SSN, credentials, bank accounts, passwords.
 * Last-4 account references (e.g. ****1234) are not flagged.
 */
export function scanText(text: string): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  if (!text) return findings;

  for (const { re, label } of NET_PROFIT_PATTERNS) {
    pushMatches(
      findings,
      text,
      re,
      "net_profit",
      "block",
      `Blocked financial disclosure: ${label}`,
    );
  }

  pushMatches(
    findings,
    text,
    SSN_PATTERN,
    "ssn",
    "block",
    "Blocked Social Security Number pattern",
  );

  for (const { re, label } of CREDENTIAL_PATTERNS) {
    pushMatches(
      findings,
      text,
      re,
      "credentials",
      "block",
      `Blocked credential: ${label}`,
    );
  }

  pushMatches(
    findings,
    text,
    BANK_ACCOUNT_PATTERN,
    "bank_account",
    "block",
    "Blocked full bank/routing account number (last4 alone is OK)",
  );

  for (const { re, label } of PASSWORD_PATTERNS) {
    pushMatches(
      findings,
      text,
      re,
      "password",
      "block",
      `Blocked ${label} disclosure`,
    );
  }

  return findings;
}

/**
 * Whether a page may be shared outside greg-only contexts.
 * Denies pages whose id matches greg-only patterns (e.g. money-full-GREG-ONLY).
 */
export function sharedPageAllowed(pageId: string): boolean {
  if (!pageId || !pageId.trim()) return false;
  return !GREG_ONLY_PAGE_PATTERNS.some((re) => re.test(pageId));
}
