// Keys the admin pages derive from labels, slugged the way the server stores them.

/** The longest action-type key the server stores (admin/router.py put_action_types). */
const ACTION_KEY_MAX_LENGTH = 80;
/** The longest pipeline stage key the form proposes. */
const STAGE_KEY_MAX_LENGTH = 40;

/** The key the server stores for a row (admin/router.py put_action_types): the key, or else the label, slugged with "_". */
export function actionKey(keyOrLabel: string): string {
  return (
    keyOrLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, ACTION_KEY_MAX_LENGTH)
      .replace(/-/g, "_") || "x"
  );
}

/** A pipeline stage key from its display label: lower case, words joined with "_". */
export function stageKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, STAGE_KEY_MAX_LENGTH);
}
