import { useState } from 'react';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { usePWAInstall } from '../use-pwa-install';

function InstallButton() {
  const install = usePWAInstall();
  const [result, setResult] = useState('pending');

  return (
    <>
      {install && (
        <button
          onClick={async () => {
            setResult((await install()) ? 'accepted' : 'dismissed');
          }}
        >
          Install
        </button>
      )}
      <output>{result}</output>
    </>
  );
}

function dispatchInstallPrompt(outcome: 'accepted' | 'dismissed') {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: vi.fn().mockResolvedValue(undefined),
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  });

  window.dispatchEvent(event);
  return event;
}

describe('usePWAInstall', () => {
  beforeEach(() => {
    window.dispatchEvent(new Event('appinstalled'));
  });

  it('offers installation after beforeinstallprompt and clears after acceptance', async () => {
    await render(<InstallButton />);
    expect(await page.getByRole('button', { name: 'Install' }).query()).toBeNull();

    const event = dispatchInstallPrompt('accepted');
    expect(event.defaultPrevented).toBe(true);

    await page.getByRole('button', { name: 'Install' }).click();

    expect(event.prompt).toHaveBeenCalledOnce();
    await expect.element(page.getByText('accepted')).toBeInTheDocument();
    expect(await page.getByRole('button', { name: 'Install' }).query()).toBeNull();
  });

  it('clears installation availability after dismissal', async () => {
    await render(<InstallButton />);
    const event = dispatchInstallPrompt('dismissed');

    await page.getByRole('button', { name: 'Install' }).click();

    expect(event.prompt).toHaveBeenCalledOnce();
    await expect.element(page.getByText('dismissed')).toBeInTheDocument();
    expect(await page.getByRole('button', { name: 'Install' }).query()).toBeNull();
  });

  it('clears installation availability when the app is installed', async () => {
    await render(<InstallButton />);
    dispatchInstallPrompt('dismissed');
    await expect.element(page.getByRole('button', { name: 'Install' })).toBeInTheDocument();

    window.dispatchEvent(new Event('appinstalled'));

    await expect.element(page.getByRole('button', { name: 'Install' })).not.toBeInTheDocument();
  });
});
