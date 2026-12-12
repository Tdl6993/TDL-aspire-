import type { EntityKind } from "./types.js";

/** Structured entity extracted from markdown (best-effort, no LLM). */
export interface EntityRecord {
  id: string;
  kind: EntityKind;
  name: string;
  aliases?: string[];
  properties?: Record<string, string>;
  sourceHeading?: string;
  confidence: number;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function pushUnique(list: EntityRecord[], entity: EntityRecord): void {
  const key = `${entity.kind}:${entity.name.toLowerCase()}`;
  if (list.some((e) => `${e.kind}:${e.name.toLowerCase()}` === key)) return;
  list.push(entity);
}

/**
 * Heuristic extractor for properties, people, and decisions from headings
 * and bullet lines. Best-effort only — no LLM.
 */
export function extractEntitiesFromMarkdown(md: string): EntityRecord[] {
  const entities: EntityRecord[] = [];
  if (!md) return entities;

  const lines = md.split(/\r?\n/);
  let currentHeading = "";

  for (const raw of lines) {
    const line = raw.trim();
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    if (heading?.[1]) {
      currentHeading = heading[1].trim();
      const h = currentHeading;

      // Property headings: "Property: 123 Main St" or address-like
      const propHeading = h.match(/^(?:property|site|job\s*site)\s*[:=-]\s*(.+)$/i);
      if (propHeading?.[1]) {
        const name = propHeading[1].trim();
        pushUnique(entities, {
          id: `property:${slugify(name)}`,
          kind: "property",
          name,
          sourceHeading: h,
          confidence: 0.85,
        });
      }

      // Decision headings
      const decisionHeading = h.match(/^(?:decision|rule)\s*[:=-]\s*(.+)$/i);
      if (decisionHeading?.[1]) {
        const name = decisionHeading[1].trim();
        pushUnique(entities, {
          id: `decision:${slugify(name)}`,
          kind: "decision",
          name,
          sourceHeading: h,
          confidence: 0.9,
        });
      }

      // People section titles alone don't create entities
      continue;
    }

    const bullet = line.match(/^[-*]\s+(?:\[[ xX]\]\s+)?(.+)$/);
    if (!bullet?.[1]) continue;
    const text = bullet[1].trim();

    // Property bullets
    const propBullet = text.match(
      /^(?:\*\*)?(?:property|address|site)(?:\*\*)?\s*[:=-]\s*(.+)$/i,
    );
    if (propBullet?.[1]) {
      const name = propBullet[1].replace(/\*\*/g, "").trim();
      pushUnique(entities, {
        id: `property:${slugify(name)}`,
        kind: "property",
        name,
        sourceHeading: currentHeading || undefined,
        confidence: 0.8,
      });
      continue;
    }

    // Address-like pattern (number + street)
    if (
      /^\d{1,5}\s+[A-Za-z]/.test(text) &&
      /\b(?:st|street|ave|avenue|rd|road|ln|lane|dr|drive|ct|court|blvd|way)\b/i.test(
        text,
      )
    ) {
      const name = text.replace(/\*\*/g, "").split(/[—|-]/)[0].trim();
      pushUnique(entities, {
        id: `property:${slugify(name)}`,
        kind: "property",
        name,
        sourceHeading: currentHeading || undefined,
        confidence: 0.65,
      });
    }

    // People bullets
    const personBullet = text.match(
      /^(?:\*\*)?(?:person|contact|owner|pm|manager|client|lead)\s*(?:\*\*)?\s*[:=-]\s*(.+)$/i,
    );
    if (personBullet?.[1]) {
      const name = personBullet[1].replace(/\*\*/g, "").trim();
      pushUnique(entities, {
        id: `person:${slugify(name)}`,
        kind: "person",
        name,
        sourceHeading: currentHeading || undefined,
        confidence: 0.8,
      });
      continue;
    }

    if (/people|contacts|team/i.test(currentHeading)) {
      const nameMatch = text.match(/^\*\*([^*]+)\*\*/);
      if (nameMatch?.[1]) {
        const name = nameMatch[1].trim();
        pushUnique(entities, {
          id: `person:${slugify(name)}`,
          kind: "person",
          name,
          sourceHeading: currentHeading,
          confidence: 0.7,
        });
      }
    }

    // Decision / commitment bullets
    const decisionBullet = text.match(
      /^(?:\*\*)?(?:decision|rule|we\s+decided)\s*(?:\*\*)?\s*[:=-]\s*(.+)$/i,
    );
    if (decisionBullet?.[1]) {
      const name = decisionBullet[1].replace(/\*\*/g, "").trim();
      pushUnique(entities, {
        id: `decision:${slugify(name)}`,
        kind: "decision",
        name,
        sourceHeading: currentHeading || undefined,
        confidence: 0.75,
      });
      continue;
    }

    if (/decisions|rules/i.test(currentHeading)) {
      const name = text.replace(/\*\*/g, "").trim();
      if (name.length > 3 && name.length < 200) {
        pushUnique(entities, {
          id: `decision:${slugify(name)}`,
          kind: "decision",
          name,
          sourceHeading: currentHeading,
          confidence: 0.55,
        });
      }
    }
  }

  return entities;
}
