/**
 * Reusable line components.
 *
 * Each function returns a {@link Line} built from generic inline segments. These
 * are the composable building blocks — heading, field, dotted-leader row,
 * divider — that the card assembler arranges. None of them know about the
 * profile data shape; they take plain strings, so they stay reusable.
 */

import { fill, span, type Line } from "../layout/inline.js";

/**
 * Non-breaking space. SVG renderers collapse leading/trailing whitespace inside
 * an individual `<tspan>`, so every intentional gap between coloured runs uses
 * NBSP, which is never collapsed. It occupies exactly one monospace column, so
 * alignment on the character grid is unaffected.
 */
const NB = " ";

/** Shortest dotted leader that still reads as one. */
const MIN_LEADER = 3;

/** A single space + dotted leader + trailing space, in leader colour. */
function dottedLeader(min = MIN_LEADER) {
  return [span(NB, "leader"), fill(".", "leader", 1, min), span(NB, "leader")];
}

/**
 * Heading row: `text ─────────────…` — title text followed by a rule that
 * stretches to the block edge. Doubles as the divider between sections.
 */
export function headingLine(text: string): Line {
  return {
    segments: [span(`${text}${NB}`, "heading"), fill("─", "rule", 1, 0)],
  };
}

/** Field row: `• Key:: …… value` with the value right-aligned. */
export function fieldLine(key: string, value: string): Line {
  return {
    segments: [
      span(`•${NB}`, "key"),
      span(`${key}::`, "key"),
      ...dottedLeader(),
      span(value, "value"),
    ],
  };
}

/** One half of a two-up stat row. */
export interface Stat {
  key: string;
  value: string;
}

/**
 * Two-up stat rows: `• A:: … n | B:: … m`. Rows are built together so each half
 * is equally wide in every row, which keeps the `|` dividers in one column.
 */
export function statPairLines(pairs: readonly (readonly [Stat, Stat])[]): Line[] {
  const textWidth = (s: Stat) => s.key.length + s.value.length;
  const left = Math.max(...pairs.map(([a]) => textWidth(a)));
  const right = Math.max(...pairs.map(([, b]) => textWidth(b)));

  const half = (s: Stat, width: number) => [
    span(`${s.key}::`, "key"),
    ...dottedLeader(MIN_LEADER + width - textWidth(s)),
    span(s.value, "value"),
  ];

  return pairs.map(([a, b]) => ({
    segments: [
      span(`•${NB}`, "key"),
      ...half(a, left),
      span(`${NB}|${NB}`, "leader"),
      ...half(b, right),
    ],
  }));
}

/** Lines-of-code row with coloured additions/deletions pinned to the right. */
export function linesOfCodeLine(
  total: string,
  additions: string,
  deletions: string,
): Line {
  return {
    segments: [
      span(`•${NB}`, "key"),
      span("Lines of Code::", "key"),
      ...dottedLeader(),
      span(total, "value"),
      span(`${NB}(${NB}`, "leader"),
      span(`${additions}++`, "additions"),
      span(`${NB},${NB}`, "leader"),
      span(`${deletions}--`, "deletions"),
      span(`${NB})`, "leader"),
    ],
  };
}
