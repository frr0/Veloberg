/**
 * What to show after a password reset link.
 *
 * The form is shown only for the account the link itself signed in. A link that
 * did not work (expired, used, or opened in another browser than the one that
 * asked for it) leaves any session already on the device untouched: that
 * account must never be offered a new password.
 */

export type ResetLink =
  | { state: 'none' }
  | { state: 'pending' }
  | { state: 'failed' }
  | { state: 'ok'; userId: string };

export type ResetScreen = 'none' | 'loading' | 'form' | 'failed-signed-in' | 'failed-signed-out';

export function passwordResetScreen(link: ResetLink, signedInUserId: string | null): ResetScreen {
  switch (link.state) {
    case 'none':
      return 'none';
    case 'pending':
      return 'loading';
    case 'failed':
      return signedInUserId ? 'failed-signed-in' : 'failed-signed-out';
    case 'ok':
      // Until the app has switched to the account of the link.
      return signedInUserId === link.userId ? 'form' : 'loading';
  }
}
