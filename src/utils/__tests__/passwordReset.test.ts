import { describe, expect, it } from 'vitest';
import { passwordResetScreen } from '../passwordReset';

describe('passwordResetScreen', () => {
  it('shows nothing special without a reset link', () => {
    expect(passwordResetScreen({ state: 'none' }, null)).toBe('none');
    expect(passwordResetScreen({ state: 'none' }, 'user-a')).toBe('none');
  });

  it('waits while the link is being checked, even with another account signed in', () => {
    expect(passwordResetScreen({ state: 'pending' }, 'user-a')).toBe('loading');
    expect(passwordResetScreen({ state: 'pending' }, null)).toBe('loading');
  });

  it('shows the form only for the account the link signed in', () => {
    expect(passwordResetScreen({ state: 'ok', userId: 'user-x' }, 'user-x')).toBe('form');
  });

  it('never shows the form for the account that was already signed in', () => {
    expect(passwordResetScreen({ state: 'ok', userId: 'user-x' }, 'user-a')).toBe('loading');
    expect(passwordResetScreen({ state: 'ok', userId: 'user-x' }, null)).toBe('loading');
  });

  it('says the link failed, signed in or not', () => {
    expect(passwordResetScreen({ state: 'failed' }, 'user-a')).toBe('failed-signed-in');
    expect(passwordResetScreen({ state: 'failed' }, null)).toBe('failed-signed-out');
  });
});
