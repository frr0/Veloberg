/**
 * The password rules set in Supabase Auth (dashboard > Authentication > Email):
 * at least 10 characters with a lowercase letter, an uppercase letter, a digit
 * and a symbol. The forms check them first so the user sees which rule failed
 * instead of the server's generic "weak password".
 */
export const MIN_PASSWORD_LENGTH = 10;

// The symbols Supabase Auth counts for the "symbols" requirement.
const SYMBOLS = '!@#$%^&*()_+-=[]{};\':"|<>?,./`~';

export const PASSWORD_RULES_TEXT =
  'Password must be at least 10 characters, with a lowercase letter, an uppercase letter, a digit and a symbol.';

/** True when the password meets every rule. */
export function isStrongPassword(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /[0-9]/.test(password) &&
    [...password].some((c) => SYMBOLS.includes(c))
  );
}
