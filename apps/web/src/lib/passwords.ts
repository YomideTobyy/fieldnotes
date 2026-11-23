// A strong first password for a new user, made in the admin's browser, to be
// handed over in person (field workers may have no email). It uses the
// browser's cryptographic random numbers, never Math.random.

/** Letters and digits that can't be confused when read aloud or copied by hand (no 0/O, 1/l/I). */
export const PASSWORD_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 16 characters from the alphabet above: about 93 bits of randomness. */
export function generatePassword(length = 16, random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  const n = PASSWORD_ALPHABET.length;
  // Rejection sampling: only bytes below the largest multiple of n are used,
  // so every character is equally likely (no "modulo bias").
  const limit = 256 - (256 % n);
  let out = '';
  while (out.length < length) {
    for (const byte of random(new Uint8Array(length * 2))) {
      if (byte < limit && out.length < length) out += PASSWORD_ALPHABET[byte % n];
    }
  }
  // Read in groups of four, e.g. "aB3d-Ef4g-...", easier to type on a phone.
  return out.match(/.{1,4}/g)!.join('-');
}
