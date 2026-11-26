// Time-ordered ids (UUID version 7) for recordings: the first 48 bits are the
// time in milliseconds, so sorting ids by text sorts recordings by when they
// were made. The server numbers takes this way ("take-1", "take-2" in the
// download names). The rest is random, so ids still never clash.

/** A UUID v7 for `now`; `random` is 10 random bytes (expo-crypto's getRandomBytes on the phone). */
export function uuidV7(now: number, random: Uint8Array): string {
  if (random.length < 10) throw new Error('uuidV7 needs 10 random bytes');
  const bytes = new Uint8Array(16);
  let time = Math.max(0, Math.floor(now));
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes.set(random.subarray(0, 10), 6);
  bytes[6] = 0x70 | (bytes[6]! & 0x0f); // version 7
  bytes[8] = 0x80 | (bytes[8]! & 0x3f); // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
