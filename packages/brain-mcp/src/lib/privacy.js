import { scanText } from "@tdl/brain-core";

/** Re-export the single privacy implementation from @tdl/brain-core. */
export {
  scanText,
  sharedPageAllowed,
  visibleToCaller,
  normalizeCaller,
} from "@tdl/brain-core";

export function checkSharedPagePrivacy(text) {
  const findings = scanText(text);
  if (findings.some((f) => f.severity === "block")) {
    return { ok: false, reasons: findings.map((f) => f.message) };
  }
  return { ok: true };
}

export function redactCredentials(text) {
  return String(text ?? "")
    .split("\n")
    .map((line) =>
      scanText(line).some((f) => f.rule === "credentials" || f.rule === "password")
        ? "[redacted credential line]"
        : line,
    )
    .join("\n");
}
