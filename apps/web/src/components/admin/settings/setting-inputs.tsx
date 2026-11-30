'use client';

import { KeyRound, Lock, Server } from 'lucide-react';
import { Badge, Button, FormField, Input, PasswordInput, Select, Switch, Textarea } from '@/components/ui';
import type { DraftValue, FieldState, SecretDraft, SettingField } from './settings-model';

/** Read-only explanation (environment variable, owner-only). */
function ReadOnlyNote({ state }: { state: FieldState }) {
  if (!state.readOnlyReason) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted">
      {state.envOverridden ? (
        <Server className="mt-0.5 size-3.5 shrink-0 text-subtle" aria-hidden="true" />
      ) : (
        <Lock className="mt-0.5 size-3.5 shrink-0 text-subtle" aria-hidden="true" />
      )}
      <span>{state.readOnlyReason}</span>
    </p>
  );
}

/**
 * A secret setting: shows whether it is set (never the value), and lets the owner replace or clear it.
 * Unset secrets show an empty input straight away.
 */
function SecretInput({
  field,
  state,
  draft,
  error,
  onChange,
}: {
  field: SettingField;
  state: FieldState;
  draft: SecretDraft;
  error?: string;
  onChange: (draft: SecretDraft) => void;
}) {
  const status = (
    <span className="flex items-center gap-1.5">
      {state.envOverridden && (
        <Badge variant="outline" size="sm">
          {state.envVar ?? 'Environment'}
        </Badge>
      )}
      {draft.mode === 'clear' ? (
        <Badge variant="warning" size="sm">
          Removed on save
        </Badge>
      ) : state.isSet ? (
        <Badge variant="success" size="sm">
          <KeyRound aria-hidden="true" />
          Set
        </Badge>
      ) : (
        <Badge variant="neutral" size="sm">
          Not set
        </Badge>
      )}
    </span>
  );

  const editing = draft.mode === 'replace' || (!state.isSet && draft.mode !== 'clear');
  return (
    <FormField label={field.label} labelAside={status} description={state.readOnly ? undefined : field.description} error={error}>
      {state.readOnly ? (
        <div className="grid gap-1.5">
          <Input value={state.isSet ? 'Hidden for security' : ''} placeholder="Not set" disabled readOnly />
          <ReadOnlyNote state={state} />
        </div>
      ) : editing ? (
        <div className="flex gap-2">
          <PasswordInput
            className="flex-1"
            autoComplete="new-password"
            spellCheck={false}
            placeholder={state.isSet ? 'Paste the new value' : (field.placeholder ?? 'Paste the value')}
            value={draft.value}
            onChange={(e) => onChange({ mode: 'replace', value: e.target.value })}
          />
          {state.isSet && (
            <Button variant="ghost" onClick={() => onChange({ mode: 'keep', value: '' })}>
              Cancel
            </Button>
          )}
        </div>
      ) : draft.mode === 'clear' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2">
          <p className="text-sm text-fg">The saved value will be removed when you save.</p>
          <Button size="sm" variant="ghost" onClick={() => onChange({ mode: 'keep', value: '' })}>
            Undo
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Input value="••••••••••••" disabled readOnly aria-label={`${field.label} (set, hidden)`} className="w-full flex-1 sm:w-auto" />
          <Button variant="secondary" onClick={() => onChange({ mode: 'replace', value: '' })} aria-label={`Replace ${field.label}`}>
            Replace
          </Button>
          <Button variant="ghost" className="text-danger hover:text-danger" onClick={() => onChange({ mode: 'clear', value: '' })} aria-label={`Clear ${field.label}`}>
            Clear
          </Button>
        </div>
      )}
    </FormField>
  );
}

/** One setting control (text, number, select, switch, textarea or secret) with its read-only state. */
export function SettingInput({
  field,
  state,
  value,
  error,
  onChange,
}: {
  field: SettingField;
  state: FieldState;
  value: DraftValue | undefined;
  error?: string;
  onChange: (value: DraftValue) => void;
}) {
  if (field.kind === 'secret') {
    const draft = typeof value === 'object' ? value : { mode: 'keep' as const, value: '' };
    return <SecretInput field={field} state={state} draft={draft} error={error} onChange={onChange} />;
  }
  if (field.kind === 'boolean') {
    return (
      <div className="grid gap-1.5">
        <Switch
          label={field.label}
          description={field.description}
          checked={value === true}
          disabled={state.readOnly}
          onCheckedChange={onChange}
        />
        <ReadOnlyNote state={state} />
        {error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
      </div>
    );
  }
  const text = typeof value === 'string' ? value : '';
  const aside = state.envOverridden ? (
    <Badge variant="outline" size="sm">
      {state.envVar ?? 'Environment'}
    </Badge>
  ) : undefined;
  return (
    <FormField label={field.label} labelAside={aside} description={field.description} error={error}>
      <div className="grid gap-1.5">
        {field.kind === 'select' ? (
          <Select
            value={text}
            disabled={state.readOnly}
            onValueChange={onChange}
            options={[
              ...(field.options ?? []),
              // An env value outside the known list is still shown.
              ...(text && !(field.options ?? []).some((o) => o.value === text) ? [{ value: text, label: text }] : []),
            ]}
          />
        ) : field.kind === 'textarea' ? (
          <Textarea
            value={text}
            rows={8}
            disabled={state.readOnly}
            maxLength={field.maxLength}
            onChange={(e) => onChange(e.target.value)}
            className="font-mono text-[0.8125rem]"
          />
        ) : (
          <Input
            type={field.kind === 'number' ? 'number' : field.kind === 'email' ? 'email' : field.kind === 'url' ? 'url' : 'text'}
            inputMode={field.kind === 'number' ? 'numeric' : undefined}
            min={field.min}
            max={field.max}
            value={text}
            placeholder={field.placeholder}
            maxLength={field.maxLength}
            disabled={state.readOnly}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onChange(e.target.value)}
            className={field.kind === 'number' || (field.maxLength ?? Infinity) <= 5 ? 'sm:w-40' : undefined}
          />
        )}
        <ReadOnlyNote state={state} />
      </div>
    </FormField>
  );
}
