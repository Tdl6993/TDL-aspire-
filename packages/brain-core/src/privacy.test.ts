import { describe, expect, it } from "vitest";
import { scanText, sharedPageAllowed } from "./privacy.js";

describe("scanText", () => {
  it("blocks net profit phrases", () => {
    const findings = scanText("Our net profit last quarter was strong.");
    expect(findings.some((f) => f.rule === "net_profit")).toBe(true);
    expect(findings.find((f) => f.rule === "net_profit")?.severity).toBe("block");
  });

  it("blocks SSN-like patterns", () => {
    const findings = scanText("Employee SSN 123-45-6789 on file.");
    expect(findings.some((f) => f.rule === "ssn")).toBe(true);
  });

  it("blocks credentials and passwords", () => {
    const text = 'api_key=sk_test_abcdefghijklmnopqrstuvwxyz password=hunter2secret';
    const findings = scanText(text);
    expect(findings.some((f) => f.rule === "credentials" || f.rule === "password")).toBe(
      true,
    );
  });

  it("blocks full bank account numbers but allows last4 style mentions", () => {
    const blocked = scanText("account number: 123456789012");
    expect(blocked.some((f) => f.rule === "bank_account")).toBe(true);

    const ok = scanText("Use account ending in 9012 for ACH.");
    expect(ok.some((f) => f.rule === "bank_account")).toBe(false);
  });

  it("returns empty for clean operational text", () => {
    expect(scanText("Schedule mulch delivery for 100 Example Lane.")).toEqual([]);
  });
});

describe("sharedPageAllowed", () => {
  it("denies greg-only money pages", () => {
    expect(sharedPageAllowed("money-full-GREG-ONLY")).toBe(false);
    expect(sharedPageAllowed("notes-GREG-ONLY")).toBe(false);
  });

  it("allows shared corpus pages", () => {
    expect(sharedPageAllowed("start-here")).toBe(true);
    expect(sharedPageAllowed("decisions-and-rules")).toBe(true);
  });
});
