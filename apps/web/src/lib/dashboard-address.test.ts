import { describe, expect, it } from 'vitest';
import { dashboardAddress } from './dashboard-address';

describe('the dashboard address for reset links (Phase 9)', () => {
  it('uses PUBLIC_WEB_URL when it is set, whatever the request says', () => {
    const headers = new Headers({ host: 'evil.example.com' });
    expect(dashboardAddress(headers, 'https://fieldnotes.example.org')).toBe('https://fieldnotes.example.org');
  });

  it('in development, the address the browser used', () => {
    expect(dashboardAddress(new Headers({ host: 'localhost:3001' }), null)).toBe('http://localhost:3001');
    expect(dashboardAddress(new Headers({ host: 'x', 'x-forwarded-host': 'dash.lan', 'x-forwarded-proto': 'https' }), null)).toBe(
      'https://dash.lan',
    );
  });
});
