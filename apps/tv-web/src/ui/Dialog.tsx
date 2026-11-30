import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { useBackHandler } from '../app/navigation';
import { FocusGroup } from '../focus/Focusable';
import { PRIORITY } from '../lib/remote';

let dialogSeq = 0;

/**
 * A modal dialog: dims the screen, keeps focus inside (boundary on all four sides), Back closes it (`onClose`),
 * and focus returns to where it was when it closes. `initialFocusKey` is focused when it opens.
 */
export function Dialog({
  title,
  children,
  onClose,
  initialFocusKey,
  className,
  testId,
  labelId,
}: {
  title?: string;
  children: ReactNode;
  onClose: () => void;
  initialFocusKey?: string;
  className?: string;
  testId?: string;
  labelId?: string;
}) {
  const [groupKey] = useStateOnce(() => `dialog-${++dialogSeq}`);
  const returnTo = useRef<string | null>(null);
  useEffect(() => {
    returnTo.current = getCurrentFocusKey() || null;
    void setFocus(initialFocusKey ?? groupKey);
    return () => {
      const target = returnTo.current;
      if (target) void setFocus(target);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useBackHandler(() => {
    onClose();
    return true;
  }, { priority: PRIORITY.dialog });
  const headingId = labelId ?? `${groupKey}-title`;
  return (
    <div className="dialog-backdrop" data-testid={testId}>
      <FocusGroup focusKey={groupKey} boundary className={`dialog ${className ?? ''}`} role="dialog" label={title}>
        {title ? (
          <h2 className="t-h1" id={headingId}>
            {title}
          </h2>
        ) : null}
        {children}
      </FocusGroup>
    </div>
  );
}

function useStateOnce<T>(init: () => T): [T] {
  const ref = useRef<{ value: T } | null>(null);
  if (!ref.current) ref.current = { value: init() };
  return [ref.current.value];
}
