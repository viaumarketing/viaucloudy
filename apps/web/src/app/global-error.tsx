'use client';

import './globals.css';

/** Last-resort boundary (the root layout itself failed): renders its own document. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className="bg-bg">
      <body className="grid min-h-dvh place-items-center bg-bg px-4 text-center text-fg">
        <title>Something went wrong · ViauCloudy</title>
        <main role="alert" className="flex max-w-md flex-col items-center gap-4">
          <h1 className="font-display text-3xl font-extrabold">ViauCloudy hit a snag</h1>
          <p className="text-muted">The app could not load. Check your connection, then try again.</p>
          <button
            type="button"
            onClick={() => retry()}
            className="focus-ring mt-2 rounded-lg bg-primary-fill px-6 py-3 font-semibold text-white hover:bg-primary-fill-hover"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
