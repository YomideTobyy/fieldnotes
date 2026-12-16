import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { english } from '../i18n/translate';
import { EmailLock } from './email-lock';

// The button and its waiting time are tested on the confirmation page
// (confirm-form.test.tsx); here the two cases where the email was late.
describe('EmailLock', () => {
  const until = '2026-12-19T10:00:00.000Z';
  const show = (lockFrom: string | null, open = false) =>
    renderToStaticMarkup(
      <EmailLock undoUntil={until} lockFrom={lockFrom} open={open}>
        <button type="button">Lock</button>
      </EmailLock>,
    );

  it('the email has not been sent: says so, never that it was, and there is no button', () => {
    const page = show(null, true);
    expect(page).toContain('has not been sent yet');
    expect(page).not.toContain('was sent a link');
    expect(page).not.toContain('<button');
  });

  it('sent so late that the undo ends first: only until when it can be undone', () => {
    const page = show('2026-12-19T12:00:00.000Z');
    expect(page).toContain(`until ${english.when(until)}`);
    expect(page).not.toContain('You can lock');
    expect(page).not.toContain('<button');
  });

  it('once the time has come: the button', () => {
    expect(show('2026-12-17T10:00:00.000Z', true)).toContain('<button');
  });
});
