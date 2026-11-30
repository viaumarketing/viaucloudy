import { useRef, useState } from 'react';
import { useRemoteKeys } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { PRIORITY } from '../../lib/remote';
import {
  acceptsTypedCharacter,
  applyKey,
  INITIAL_KEYBOARD_STATE,
  KEYBOARD_COLUMNS,
  keyboardRows,
  type KeyboardMode,
  type KeyboardState,
  type KeyDef,
} from './model';
import './keyboard.css';

export interface KeyboardProps {
  mode: KeyboardMode;
  value: string;
  onChange(value: string): void;
  /** The "Next" key (not shown for search). */
  onSubmit?(): void;
  submitLabel?: string;
  maxLength?: number;
  /** Accept typing on a hardware keyboard (browser preview, USB / Bluetooth keyboards on the TV). Default true. */
  acceptTyping?: boolean;
  focusKey?: string;
  testId?: string;
}

/**
 * The remote-operated keyboard: an alphabetical grid (TV keyboards are alphabetical — no hunting for letters on
 * QWERTY with arrow keys), a numbers / symbols layer and big Space / Delete / Clear keys. Focus stays on the
 * "123" / "abc" key when the layer changes, and the grid remembers its last key when focus comes back.
 */
export function Keyboard({
  mode,
  value,
  onChange,
  onSubmit,
  submitLabel = 'Next',
  maxLength = 256,
  acceptTyping = true,
  focusKey = 'keyboard',
  testId = 'keyboard',
}: KeyboardProps) {
  const [state, setState] = useState<KeyboardState>(INITIAL_KEYBOARD_STATE);
  const latest = useRef({ value, onChange, onSubmit, mode, maxLength, state });
  latest.current = { value, onChange, onSubmit, mode, maxLength, state };

  const press = (key: KeyDef) => {
    const current = latest.current;
    const result = applyKey(current.value, key, current.state, current.maxLength);
    if (result.value !== current.value) current.onChange(result.value);
    if (result.state !== current.state) setState(result.state);
    if (result.submit) current.onSubmit?.();
  };

  // A hardware keyboard types directly; Backspace deletes (and goes Back once the field is empty).
  useRemoteKeys(
    (_key, event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      const current = latest.current;
      if (event.key === 'Backspace') {
        // Held Backspace clears the field, and stops there: only a fresh press on an empty field goes Back.
        if (!current.value) return event.repeat;
        current.onChange(current.value.slice(0, -1));
        return true;
      }
      if (event.key && event.key.length === 1 && acceptsTypedCharacter(current.mode, event.key)) {
        current.onChange((current.value + event.key).slice(0, current.maxLength));
        return true;
      }
      return false;
    },
    { enabled: acceptTyping, priority: PRIORITY.typing },
  );

  const rows = keyboardRows(mode, state);
  return (
    <FocusGroup
      focusKey={focusKey}
      className="keyboard"
      role="group"
      label="Keyboard"
      testId={testId}
      style={{ gridTemplateColumns: `repeat(${KEYBOARD_COLUMNS}, 88px)` }}
    >
      {rows.flatMap((row) =>
        row.map((key) => {
          const span = key.span ?? 1;
          const isSubmit = key.action === 'submit';
          const label = isSubmit ? submitLabel : key.label;
          const active =
            (key.action === 'shift' && state.shift) || (key.action === 'layer' && state.layer === 'symbols');
          const wide = label.length > 2;
          return (
            <Focusable
              key={key.id}
              focusKey={`${focusKey}:${key.id}`}
              className={[
                'kb-key',
                'ring',
                wide && 'kb-key-wide',
                isSubmit && 'kb-key-submit',
                active && 'kb-key-active',
              ]
                .filter(Boolean)
                .join(' ')}
              style={span > 1 ? { gridColumn: `span ${span}` } : undefined}
              label={key.name ?? label}
              pressed={key.action === 'shift' || key.action === 'layer' ? active : undefined}
              onEnter={() => press(key)}
              testId={`key-${key.id}`}
            >
              {label}
            </Focusable>
          );
        }),
      )}
    </FocusGroup>
  );
}
