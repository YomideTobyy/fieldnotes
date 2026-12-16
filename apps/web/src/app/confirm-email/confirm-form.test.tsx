// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { english } from '../../i18n/translate';
import { ConfirmEmailForm } from './confirm-form';

// The page behind the confirmation link, in a simulated browser with a fake
// clock. (The real-browser test can't reach it: email is off there.)

const HOUR = 3_600_000;
const LINK = 'L'.repeat(43);
const LOCK = 'K'.repeat(43);
const START = new Date('2026-12-16T10:00:00.000Z');
const inHours = (hours: number) => new Date(START.getTime() + hours * HOUR).toISOString();

const lock = vi.fn(async (_token: string): Promise<string> => 'locked');
vi.mock('./actions', () => ({
  checkEmailLinkAction: async () => ({ valid: true, newEmail: 'new@example.org', expiresAt: inHours(1) }),
  confirmEmailAction: async () => ({
    ok: true,
    changed: { email: 'new@example.org', signedOut: 0, platformOwner: false, undoUntil: inHours(72), lockFrom: inHours(24), lockToken: LOCK },
  }),
  lockConfirmedEmailAction: (token: string) => lock(token),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('the page that confirms a new email address', () => {
  let root: Root;
  let page: HTMLElement;
  const lockButton = () => [...page.querySelectorAll('button')].find((b) => b.textContent === 'Lock this change now');

  beforeEach(async () => {
    vi.useFakeTimers({ now: START });
    lock.mockClear();
    page = document.body.appendChild(document.createElement('div'));
    root = createRoot(page);
    window.location.hash = `#token=${LINK}`;
    await act(async () => root.render(<ConfirmEmailForm />));
    await act(async () => vi.advanceTimersByTime(0)); // takeLinkToken waits for a moment
    expect(window.location.href).not.toContain(LINK);
    page.querySelector('input')!.value = 'secret-123';
    await act(async () => page.querySelector('form')!.requestSubmit());
  });
  afterEach(() => {
    act(() => root.unmount());
    page.remove();
    vi.useRealTimers();
  });

  it('says from when the change can be locked, without a button; it appears 24 hours after the change', async () => {
    expect(page.textContent).toContain('new@example.org');
    expect(page.textContent).toContain(`can undo this change until ${english.when(inHours(72))}`);
    expect(page.textContent).toContain(`You can lock this change from ${english.when(inHours(24))}.`);
    expect(page.textContent).toContain('It can be later if the email to your previous address is delayed');
    expect(lockButton()).toBeUndefined();
    await act(async () => vi.advanceTimersByTime(24 * HOUR - 1));
    expect(lockButton()).toBeUndefined();
    await act(async () => vi.advanceTimersByTime(1));
    expect(page.textContent).not.toContain('You can lock this change from');
    await act(async () => lockButton()!.click());
    expect(lock).toHaveBeenCalledWith(LOCK);
    expect(page.textContent).toContain('Locked.');
    expect(lockButton()).toBeUndefined();
  });

  it('says so when the server refuses', async () => {
    await act(async () => vi.advanceTimersByTime(24 * HOUR));
    // The email was delayed, or this device's clock is ahead: too early.
    lock.mockResolvedValueOnce('too_early');
    await act(async () => lockButton()!.click());
    expect(page.querySelector('[role=alert]')!.textContent).toContain("can't be locked yet");
    lock.mockResolvedValueOnce('failed');
    await act(async () => lockButton()!.click());
    expect(page.querySelector('[role=alert]')!.textContent).toContain('Account page');
    expect(lockButton()).toBeDefined();
  });
});
