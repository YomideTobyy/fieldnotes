import { describe, expect, it } from 'vitest';
import { defaultServerAddress } from './server-address';

describe('pre-filled server address', () => {
  it("uses Expo's address for the computer, with the API's port", () => {
    expect(defaultServerAddress({ hostUri: '192.168.18.3:8081', apiPort: 3000 })).toBe('192.168.18.3:3000');
    expect(defaultServerAddress({ hostUri: '192.168.18.3:8081', apiPort: '3002' })).toBe('192.168.18.3:3002');
    expect(defaultServerAddress({ hostUri: 'exp://10.0.0.7:8081/--/', apiPort: 3000 })).toBe('10.0.0.7:3000');
    expect(defaultServerAddress({ hostUri: '[fe80::1]:8081', apiPort: 3000 })).toBe('[fe80::1]:3000');
  });

  it('a built-in address wins', () => {
    expect(defaultServerAddress({ explicitUrl: ' https://fieldnotes.example.org ', hostUri: '192.168.18.3:8081', apiPort: 3000 })).toBe(
      'https://fieldnotes.example.org',
    );
  });

  it('stays empty when there is nothing reliable to use', () => {
    expect(defaultServerAddress({})).toBe(''); // a release build: no Expo server
    expect(defaultServerAddress({ hostUri: 'abc-anonymous-8081.exp.direct', apiPort: 3000 })).toBe(''); // tunnel
    expect(defaultServerAddress({ hostUri: '192.168.18.3:8081', apiPort: 'nope' })).toBe('');
    expect(defaultServerAddress({ hostUri: '192.168.18.3:8081', apiPort: 70_000 })).toBe('');
    expect(defaultServerAddress({ hostUri: 'bad host!:8081', apiPort: 3000 })).toBe('');
  });

  it('ignores values that are not text instead of crashing (it runs as the app opens)', () => {
    expect(defaultServerAddress({ explicitUrl: {}, hostUri: '192.168.18.3:8081', apiPort: 3000 })).toBe('192.168.18.3:3000');
    expect(defaultServerAddress({ explicitUrl: 42, hostUri: { host: 'x' }, apiPort: 3000 })).toBe('');
    expect(defaultServerAddress({ explicitUrl: null, hostUri: null, apiPort: null })).toBe('');
  });
});
