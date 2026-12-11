// Runs once when the dashboard's server starts (Next.js "instrumentation").
// The settings are checked now, not at the first page view, so a server with a
// wrong or placeholder setting stops at once with a clear message: the
// container then never reports healthy, and scripts/deploy.sh rolls back
// instead of printing "Done".

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { webEnv } = await import('./lib/env');
  try {
    webEnv();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
