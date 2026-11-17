// Identity palettes: colours that tell people, threat actors and teams apart. They are data, not
// theme. The same id always gets the same colour, in both themes, and the canvas and SVG renderers
// that draw them (shared/map, the link chart) can't read CSS custom properties from presentation
// attributes. This module is the one place colours may live in TypeScript (docs/style/typescript.md §6).

/** A person's avatar colour, picked by a hash of their id. Each is dark enough for white initials
 * (4.5:1), in both themes. */
export const AVATAR_PALETTE = Object.freeze([
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#c2410c",
  "#15803d",
  "#0e7490",
  "#9333ea",
  "#a16207",
  "#dc2626",
  "#0f766e",
] as const);

/** The avatar colour for someone with no id. */
export const AVATAR_NEUTRAL = "#6b7280";

/** A threat actor's colour (TTP lines, badges, link-chart groups), picked by a hash of its id. */
export const ACTOR_PALETTE = Object.freeze([
  "#d9480f",
  "#7048e8",
  "#0c8599",
  "#c2255c",
  "#2b8a3e",
  "#e67700",
  "#1971c2",
  "#5f3dc4",
] as const);

/** The colour of the default ("unknown") actor, and of a missing one. */
export const ACTOR_NEUTRAL = "#868e96";

/** One colour per team, in creation order (the backend's `color` slot). Dark enough for white text
 * in both themes, and distinct from the red, grey and blue band colours. */
export const TEAM_PALETTE = Object.freeze([
  "#0f766e",
  "#6d28d9",
  "#c2410c",
  "#be185d",
  "#0369a1",
  "#4d7c0f",
  "#a16207",
  "#4338ca",
] as const);
