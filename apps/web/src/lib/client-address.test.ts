import { describe, expect, it } from 'vitest';
import { clientAddress } from './client-address';

describe("the visitor's address for the API's rate limits", () => {
  it('the last X-Forwarded-For entry, only if it is an IP address', () => {
    expect(clientAddress(new Headers({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientAddress(new Headers({ 'x-forwarded-for': '10.0.0.1, 198.51.100.7' }))).toBe('198.51.100.7');
    expect(clientAddress(new Headers({ 'x-forwarded-for': '2001:db8::1' }))).toBe('2001:db8::1');
    expect(clientAddress(new Headers({ 'x-forwarded-for': 'not-an-ip' }))).toBeNull();
    expect(clientAddress(new Headers({ 'x-forwarded-for': '203.0.113.9 extra' }))).toBeNull();
    expect(clientAddress(new Headers())).toBeNull();
  });
});
