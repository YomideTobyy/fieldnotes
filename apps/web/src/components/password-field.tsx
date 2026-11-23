'use client';

import { useState } from 'react';
import { generatePassword } from '../lib/passwords';

/**
 * A password input with a "Generate" button. The password is shown as text,
 * because the admin has to pass it on to the user (in person: field workers
 * may have no email). It never leaves this form except to set the password.
 */
export function PasswordField({ id, label, error }: { id: string; label: string; error?: string }) {
  const [value, setValue] = useState('');
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="with-button">
        <input
          id={id}
          name="password"
          type="text"
          autoComplete="new-password"
          spellCheck={false}
          minLength={8}
          maxLength={128}
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={Boolean(error)}
          className="mono"
        />
        <button type="button" className="button secondary" onClick={() => setValue(generatePassword())}>
          Generate
        </button>
      </div>
      <p className="hint">At least 8 characters. Give it to the person directly; they can't reset it themselves.</p>
      {error && <p className="field-error">{error}</p>}
    </>
  );
}
