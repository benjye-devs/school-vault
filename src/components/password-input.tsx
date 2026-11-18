'use client';

import { useState, type ChangeEvent, type ReactNode } from 'react';

interface PasswordInputProps {
  id: string;
  name: string;
  autoComplete?: string;
  required?: boolean;
  autoFocus?: boolean;
  className?: string;
  icon?: ReactNode;
  value?: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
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
  className = 'cv-input',
  icon,
  value,
  onChange,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const hasIcon = icon !== undefined;

  return (
    <div className="relative">
      {hasIcon ? <span className="auth-input-icon">{icon}</span> : null}
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        className={className}
        style={{
          paddingRight: '4.1rem',
          ...(hasIcon ? { paddingLeft: '2.65rem' } : {}),
        }}
        autoComplete={autoComplete}
        required={required}
        autoFocus={autoFocus}
        value={value}
        onChange={onChange}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        className="absolute inset-y-0 right-1 my-auto h-7 rounded px-2 text-xs font-medium text-muted transition-colors hover:text-ink"
        aria-controls={id}
        aria-pressed={visible}
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}
