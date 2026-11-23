'use client';

// Shown when a page fails to render, most often because the API or Redis is
// not running. (Error pages must run in the browser, hence 'use client'.)

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="login">
      <div className="card">
        <h1>Something went wrong</h1>
        <p className="muted">
          The dashboard could not load this page. Check that the API (pnpm api:dev) and Redis (pnpm infra:up) are
          running, then try again.
        </p>
        <button className="button" type="button" onClick={() => reset()}>
          Try again
        </button>
      </div>
    </main>
  );
}
