import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import '@/styles/globals.css';
import { FolderHandleContext, type FolderHandleContextType } from '@/context/folder-context';
import ToolTipWrapper from '../tooltip-wrapper';
import { TooltipProvider } from '../tooltip';

function withSettings(EnableToolTip: boolean | undefined) {
  return {
    settings: { EnableToolTip },
  } as unknown as FolderHandleContextType;
}

function Harness({ enabled, side, label }: { enabled: boolean | undefined; side?: 'top' | 'right'; label: string }) {
  return (
    <FolderHandleContext.Provider value={withSettings(enabled)}>
      <TooltipProvider>
        <ToolTipWrapper Label={label} side={side}>
          <button>Hover target</button>
        </ToolTipWrapper>
      </TooltipProvider>
    </FolderHandleContext.Provider>
  );
}

describe('ToolTipWrapper', () => {
  it('renders children without a tooltip when tooltips are disabled', async () => {
    await render(<Harness enabled={false} label="Hidden label" />);
    await expect.element(page.getByRole('button', { name: 'Hover target' })).toBeVisible();
    await page.getByRole('button', { name: 'Hover target' }).hover();
    expect(document.body.textContent).not.toContain('Hidden label');
  });

  it('wraps children in a tooltip trigger when tooltips are enabled', async () => {
    await render(<Harness enabled label="Shown label" />);
    const trigger = page.getByRole('button', { name: 'Hover target' });
    await expect.element(trigger).toBeVisible();
    await trigger.hover();
    await expect.element(page.getByText('Shown label')).toBeVisible();
  });

  it('defaults to showing a tooltip when the setting is unset', async () => {
    await render(<Harness enabled={undefined} label="Default label" side="right" />);
    const trigger = page.getByRole('button', { name: 'Hover target' });
    await trigger.hover();
    await expect.element(page.getByText('Default label')).toBeVisible();
  });
});

const { mockGo } = vi.hoisted(() => ({
  mockGo: vi.fn(),
}));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { go: mockGo } }),
}));

import BackButton from '../back-button';

function dispatchKeydown(key: string, target: EventTarget = document.body) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  const windowListener = vi.fn();
  window.addEventListener('keydown', windowListener);
  target.dispatchEvent(event);
  window.removeEventListener('keydown', windowListener);
  return { event, windowListener };
}

describe('BackButton', () => {
  beforeEach(() => {
    mockGo.mockReset();
  });

  it('shows the default label and navigates back on click', async () => {
    await render(<BackButton />);
    const button = page.getByRole('button', { name: 'Back' });
    await expect.element(button).toBeVisible();
    await button.click();
    expect(mockGo).toHaveBeenCalledWith(-1);
  });

  it('uses a custom label', async () => {
    await render(<BackButton Label="Return" />);
    await expect.element(page.getByRole('button', { name: 'Return' })).toBeVisible();
  });

  it('navigates back on Escape and cancels the browser event', async () => {
    await render(<BackButton />);

    const { event, windowListener } = dispatchKeydown('Escape');

    expect(mockGo).toHaveBeenCalledWith(-1);
    expect(event.defaultPrevented).toBe(true);
    expect(windowListener).not.toHaveBeenCalled();
  });

  it('handles Escape while an editable field has focus', async () => {
    await render(
      <>
        <BackButton />
        <textarea aria-label="Notes" />
      </>,
    );

    const textarea = document.querySelector('textarea');
    expect(textarea).not.toBeNull();
    textarea?.focus();

    dispatchKeydown('Escape', textarea ?? document.body);

    expect(document.activeElement).toBe(textarea);
    expect(mockGo).toHaveBeenCalledWith(-1);
  });

  it('does not navigate from Escape when Silence is set, but still cancels the event', async () => {
    await render(<BackButton Silence />);

    const { event, windowListener } = dispatchKeydown('Escape');

    expect(mockGo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    expect(windowListener).not.toHaveBeenCalled();
  });

  it('still navigates from the click when Silence is set', async () => {
    await render(<BackButton Silence />);
    await page.getByRole('button', { name: 'Back' }).click();
    expect(mockGo).toHaveBeenCalledWith(-1);
  });

  it('uses only the most recently registered Escape handler', async () => {
    await render(
      <>
        <BackButton />
        <BackButton Silence />
      </>,
    );

    dispatchKeydown('Escape');

    expect(mockGo).not.toHaveBeenCalled();
  });

  it('removes its Escape listener when unmounted', async () => {
    const view = await render(<BackButton />);
    view.unmount();

    const { event } = dispatchKeydown('Escape');

    expect(mockGo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not respond to other keys', async () => {
    await render(<BackButton />);

    const { event } = dispatchKeydown('Enter');

    expect(mockGo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});
