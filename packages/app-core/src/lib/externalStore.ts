/** Minimal observable state container compatible with React's `useSyncExternalStore`. */
export class ExternalStore<T> {
  private readonly listeners = new Set<() => void>();

  constructor(private state: T) {}

  readonly getSnapshot = (): T => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  protected setState(next: T): void {
    if (Object.is(next, this.state)) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}
