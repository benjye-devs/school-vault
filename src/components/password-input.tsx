'use client';

import { useState } from 'react';

interface PasswordInputProps {
  id: string;
  name: string;
  autoComplete?: string;
  required?: boolean;
  autoFocus?: boolean;
}

/**
 * A password box with a Show/Hide control, so people can check what they typed
 * before submitting — especially useful on phones.
 */
export function PasswordInput({
  id,
  name,
  autoComplete,
  required = true,
  autoFocus = false,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        className="cv-input"
        style={{ paddingRight: '3.75rem' }}
        autoComplete={autoComplete}
        required={required}
        autoFocus={autoFocus}
      />
      <button
        type="button"
        onClick={() => setVisible((value) => !value)}
        className="absolute inset-y-0 right-1 my-auto h-7 rounded px-2 text-xs font-medium text-muted hover:text-ink"
        aria-controls={id}
        aria-pressed={visible}
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}
