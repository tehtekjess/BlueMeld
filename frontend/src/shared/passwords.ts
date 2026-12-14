// The rule a new local password must meet, as people are told it: the Admin user dialog and the first-run setup.

/** A new password's least length, for when the server hasn't said (its `options.password_min_chars`, which it
 * enforces; the server also refuses common passwords). */
export const PASSWORD_MIN_CHARS = 12;

/** The rule a new password must meet, shown next to the password field. */
export function passwordRule(minChars: number): string {
  return `At least ${minChars} characters, and not a common password.`;
}
