// Whether the viewer asked for less motion: the chart then settles at once and moves the camera
// without animating.

/** True when the viewer's system asks for reduced motion (read once, when the module loads). */
export const prefersReducedMotion: boolean =
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
