import { describe, expect, it } from 'vitest';
import { isStrongPassword } from '../passwordRules';

describe('isStrongPassword', () => {
  it('accepts 10 characters with every kind of character', () => {
    expect(isStrongPassword('Abcdefg1!x')).toBe(true);
  });

  it.each([
    ['shorter than 10', 'Abcdef1!x'],
    ['no lowercase', 'ABCDEFG1!X'],
    ['no uppercase', 'abcdefg1!x'],
    ['no digit', 'Abcdefgh!x'],
    ['no symbol', 'Abcdefgh1x'],
    ['a space is not a symbol', 'Abcdefg1 x'],
  ])('rejects a password with %s', (_case, password) => {
    expect(isStrongPassword(password)).toBe(false);
  });
});
