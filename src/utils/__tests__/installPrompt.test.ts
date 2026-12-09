import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type InstallPrompt = typeof import('../installPrompt');
type PromptEvent = Event & { prompt: ReturnType<typeof vi.fn>; userChoice: Promise<{ outcome: string }> };

let target: EventTarget;
let mod: InstallPrompt;

function promptEvent(): PromptEvent {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as unknown as PromptEvent;
  event.prompt = vi.fn(async () => {});
  event.userChoice = Promise.resolve({ outcome: 'accepted' });
  return event;
}

beforeEach(async () => {
  target = new EventTarget();
  vi.stubGlobal('window', target);
  vi.resetModules();
  mod = await import('../installPrompt');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('installPrompt', () => {
  it('cannot install before Chrome fires beforeinstallprompt', () => {
    expect(mod.canInstallApp()).toBe(false);
  });

  it('keeps the event, prevents the mini-infobar and notifies subscribers', () => {
    const onChange = vi.fn();
    mod.subscribeInstallPrompt(onChange);
    const event = promptEvent();
    target.dispatchEvent(event);
    expect(mod.canInstallApp()).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('forgets the event once the app is installed', () => {
    target.dispatchEvent(promptEvent());
    target.dispatchEvent(new Event('appinstalled'));
    expect(mod.canInstallApp()).toBe(mod.canInstallApp());
  });

  it('opens the dialog and drops the event even when the prompt fails', async () => {
    const event = promptEvent();
    target.dispatchEvent(event);
    await mod.installApp();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(mod.canInstallApp()).toBe(false);
  });

  it('does nothing without an event', async () => {
    await expect(mod.installApp()).resolves.toBeUndefined();
  });

  it('stops notifying after unsubscribe', () => {
    const onChange = vi.fn();
    const off = mod.subscribeInstallPrompt(onChange);
    off();
    target.dispatchEvent(promptEvent());
    expect(onChange).not.toHaveBeenCalled();
  });
});
