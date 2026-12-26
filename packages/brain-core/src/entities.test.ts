import { describe, expect, it } from "vitest";
import { extractEntitiesFromMarkdown } from "./entities.js";

describe("extractEntitiesFromMarkdown", () => {
  it("extracts properties, people, and decisions", () => {
    const md = `# Decisions

## People

- **Casey Quinn** — PM (synthetic)

## Sites

- Property: 55 Fixture Road
- 12 Sample Street — demo lot

## Rules

- Decision: Always confirm underground locates
- Rule: Photos before and after every bed install
`;
    const entities = extractEntitiesFromMarkdown(md);
    expect(entities.some((e) => e.kind === "person" && /Casey/.test(e.name))).toBe(true);
    expect(entities.some((e) => e.kind === "property")).toBe(true);
    expect(entities.some((e) => e.kind === "decision")).toBe(true);
  });
});
