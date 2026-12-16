import { useSyncExternalStore } from 'react';

/**
 * Browser-provided install event retained until the user responds to its prompt.
 * The prompt is one-shot and must be triggered from a user gesture.
 */
interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

/**
 * Shared external-store state lets the browser event be captured before a hook consumer
 * mounts and lets all consumers observe the same install availability.
 */
let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

/** Notifies subscribed React consumers to read the current install state again. */
function notifyListeners() {
  listeners.forEach((listener) => listener());
}

/** Registers an external-store subscriber and removes it when it unsubscribes. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Opens the deferred browser prompt and resolves whether the user accepted it.
 * Availability is cleared after either choice so the one-shot prompt cannot be reused.
 */
async function installPWA() {
  if (!deferredPrompt) {
    throw new Error('Not allowed to prompt.');
  }

  const prompt = deferredPrompt;
  void prompt.prompt();
  const { outcome } = await prompt.userChoice;
  deferredPrompt = null;
  notifyListeners();
  return outcome === 'accepted';
}

/** Returns the install action only while the browser has supplied a prompt event. */
function getSnapshot() {
  return deferredPrompt ? installPWA : null;
}

// Capture the one-time browser event at module load rather than waiting for a component effect.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Suppress the browser's automatic prompt so the app can offer its own install control.
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    // The app is already installed; remove any still-pending install action.
    if (deferredPrompt) {
      deferredPrompt = null;
      notifyListeners();
    }
  });
}

/**
 * Exposes the browser's PWA install prompt to React components.
 *
 * The action is `null` until the browser reports that installation is available. When
 * called from a user gesture, it prompts for installation and resolves to `true` only
 * when the user accepts. The server snapshot is always `null`.
 *
 * @returns The install action, or `null` when no prompt is available.
 */
export function usePWAInstall() {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
