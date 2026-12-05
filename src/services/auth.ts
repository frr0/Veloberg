/**
 * Every call to the authentication provider (Supabase Auth). The rest of the
 * app imports only from here, so changing provider touches this file.
 *
 * Google sign-in uses PKCE (`flowType` in ./supabase/client.ts).
 */
import { isSupabaseConfigured, supabase } from './supabase/client';
import { t } from '../i18n';

export interface AuthUser {
  id: string;
  email?: string;
}

export const isAuthConfigured = isSupabaseConfigured;

function requireAuth() {
  if (!supabase) throw new Error(t('Supabase is not configured.'));
  return supabase.auth;
}

const toUser = (user: { id: string; email?: string } | undefined | null): AuthUser | null =>
  user ? { id: user.id, email: user.email } : null;

/** The signed-in user restored from the stored session, or null. */
export async function getSessionUser(): Promise<AuthUser | null> {
  const { data } = await requireAuth().getSession();
  return toUser(data.session?.user);
}

/** The session JWT the Worker expects in the Authorization header, or null. */
export async function getAccessToken(): Promise<string | null> {
  const { data } = await requireAuth().getSession();
  return data.session?.access_token ?? null;
}

/** Calls `listener` on every session change. Returns the unsubscribe function. */
export function onAuthStateChange(listener: (user: AuthUser | null) => void): () => void {
  const { data } = requireAuth().onAuthStateChange((_event, session) => listener(toUser(session?.user)));
  return () => data.subscription.unsubscribe();
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const { error } = await requireAuth().signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
}

/** Sign-up with an email that already has an account: the user should sign in. */
export class EmailAlreadyRegisteredError extends Error {
  constructor() {
    super(t('This email already has an account: sign in with your password.'));
    this.name = 'EmailAlreadyRegisteredError';
  }
}

export async function signUpWithPassword(
  email: string,
  password: string,
  fullName: string | undefined,
  emailRedirectTo: string
): Promise<{ needsEmailConfirmation: boolean }> {
  const { data, error } = await requireAuth().signUp({
    email: email.trim(),
    password,
    options: {
      data: fullName?.trim() ? { full_name: fullName.trim() } : undefined,
      emailRedirectTo,
    },
  });
  if (error) {
    if (error.code === 'user_already_exists' || /already registered/i.test(error.message)) {
      throw new EmailAlreadyRegisteredError();
    }
    throw error;
  }
  // With email confirmation on, Supabase answers an existing address as if the
  // sign-up worked, with no identities on the user and no email sent.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new EmailAlreadyRegisteredError();
  }
  return { needsEmailConfirmation: !data.session };
}

/**
 * Emails a link to choose a new password. The link opens `redirectTo` signed in;
 * Supabase does not say whether the address has an account.
 */
export async function sendPasswordResetEmail(email: string, redirectTo: string): Promise<void> {
  const { error } = await requireAuth().resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) throw error;
}

/** Sets a new password for the signed-in user (after the reset link). */
export async function updatePassword(password: string): Promise<void> {
  const { error } = await requireAuth().updateUser({ password });
  if (error) throw error;
}

/**
 * The account a password reset link signed in. Supabase reads the link while
 * the client starts, before the app subscribes, so the event is caught here,
 * as soon as this module loads.
 */
let recoveryUserId: string | null = null;
supabase?.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY' && session?.user) recoveryUserId = session.user.id;
});

/**
 * After a password reset link: the id of the account the link signed in, or
 * null when the link did not work (expired, already used, or opened in another
 * browser). Waits until Supabase has read the link.
 */
export async function passwordResetLinkUser(): Promise<string | null> {
  await requireAuth().initialize();
  return recoveryUserId;
}

/** Calls `listener` with the account a password reset link has just signed in. */
export function onPasswordRecovery(listener: (userId: string) => void): () => void {
  const { data } = requireAuth().onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session?.user) listener(session.user.id);
  });
  return () => data.subscription.unsubscribe();
}

/**
 * Starts Google sign-in. With `skipBrowserRedirect` (phone app) nothing navigates
 * and the caller opens the returned URL itself.
 */
export async function signInWithGoogle(options: {
  redirectTo: string;
  skipBrowserRedirect?: boolean;
}): Promise<string | null> {
  const { data, error } = await requireAuth().signInWithOAuth({ provider: 'google', options });
  if (error) throw error;
  return data?.url ?? null;
}

/** Finishes Google sign-in with the one-time code of the return link. */
export async function exchangeCodeForSession(code: string): Promise<void> {
  const { error } = await requireAuth().exchangeCodeForSession(code);
  if (error) throw error;
}

/** `local` drops the session on this device without asking the server. */
export async function signOut(scope?: 'local'): Promise<void> {
  const { error } = await requireAuth().signOut(scope ? { scope } : undefined);
  if (error) throw error;
}
