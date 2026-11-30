import { maskPassword } from '../../lib/format';
import './keyboard.css';

/**
 * What has been typed with the on-screen keyboard: a large read-only field with a caret (the keyboard is the
 * input; TV engines would pop up their own IME for a real <input>).
 */
export function TextField({
  label,
  value,
  placeholder,
  secret = false,
  revealed = false,
  active = true,
  error,
  testId,
}: {
  label: string;
  value: string;
  placeholder?: string;
  secret?: boolean;
  revealed?: boolean;
  /** The keyboard types into this field now. */
  active?: boolean;
  error?: string | null;
  testId?: string;
}) {
  const shown = secret && !revealed ? maskPassword(value) : value;
  return (
    <div className={`text-field ${active ? 'is-active' : ''} ${error ? 'has-error' : ''}`} data-testid={testId}>
      <div className="text-field-label t-small t-muted">{label}</div>
      <div className="text-field-box" role="textbox" aria-readonly="true" aria-label={label} aria-invalid={!!error || undefined}>
        {shown ? <span className="text-field-value">{shown}</span> : null}
        {active ? <span className="text-field-caret" aria-hidden="true" /> : null}
        {shown ? null : <span className="text-field-placeholder">{placeholder}</span>}
      </div>
      {error ? (
        <div className="text-field-error t-small t-danger" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
