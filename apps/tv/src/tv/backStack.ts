/**
 * The app's Back / Menu button handlers, innermost (most recently registered) first: a track menu closes
 * before the player's controls hide, which happens before the player closes. Pure (no React Native imports),
 * unit tested; tv/back.tsx binds it to the platform.
 */
export type BackHandlerFn = () => boolean;

interface Entry {
  handler: BackHandlerFn;
}

export class BackStack {
  private entries: Entry[] = [];
  private listeners = new Set<() => void>();

  /** Registers a handler on top of the stack; returns its removal. */
  push(handler: BackHandlerFn): () => void {
    const entry: Entry = { handler };
    this.entries.push(entry);
    this.emit();
    return () => {
      const index = this.entries.indexOf(entry);
      if (index >= 0) {
        this.entries.splice(index, 1);
        this.emit();
      }
    };
  }

  /** Offers the press to the handlers from the top; true when one of them consumed it. */
  dispatch(): boolean {
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      const entry = this.entries[index];
      if (entry && entry.handler()) return true;
    }
    return false;
  }

  get size(): number {
    return this.entries.length;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const listener of [...this.listeners]) listener();
  }
}

/**
 * Whether the Apple TV Menu button should reach the app. tvOS guidelines: Menu on the app's top level goes
 * to the Apple TV home screen, so the key is only captured while there is somewhere to go back to.
 */
export function shouldCaptureMenuKey(handlers: number, canGoBack: boolean): boolean {
  return handlers > 0 || canGoBack;
}
