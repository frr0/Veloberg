/**
 * Chrome's install prompt for the web app (Android and desktop). Chrome fires
 * `beforeinstallprompt` once the site is installable and not yet installed; the
 * event is kept here so the app can show its own "Install app" button.
 * Never fires inside the Android/iOS app or in browsers without PWA install.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export const canInstallApp = (): boolean => deferred !== null;

export const subscribeInstallPrompt = (onChange: () => void): (() => void) => {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
};

/** Opens Chrome's install dialog. The event can be used once, so it is dropped either way. */
export const installApp = async (): Promise<void> => {
  const event = deferred;
  if (!event) return;
  await event.prompt();
  deferred = null;
  notify();
  await event.userChoice;
};
