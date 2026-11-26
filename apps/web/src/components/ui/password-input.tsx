'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Input, type InputProps } from './input';

export type PasswordInputProps = Omit<InputProps, 'type' | 'endAdornment'>;

/** Password field with a show/hide toggle (the toggle never submits and keeps focus order sensible). */
export function PasswordInput(props: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      autoComplete="current-password"
      spellCheck={false}
      autoCapitalize="none"
      {...props}
      type={visible ? 'text' : 'password'}
      endAdornment={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          // A toggle button keeps its name; `aria-pressed` carries the state ("Show password, pressed").
          aria-label="Show password"
          aria-pressed={visible}
          className="focus-ring inline-flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-white/8 hover:text-fg [&_svg]:size-4"
        >
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </button>
      }
    />
  );
}
