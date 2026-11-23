import type { ReactNode } from 'react';
import { requireAdmin } from '../../lib/server';

// The frame around every dashboard page: brand, sections, who is signed in.
// (Each page checks the session itself as well; see requireAdmin.)

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { user } = await requireAdmin();
  return (
    <>
      <header className="topbar">
        <span className="brand">FieldNotes</span>
        <nav aria-label="Sections">
          <a href="/">Home</a>
          {/* Built in the next phases. */}
          <span title="Coming in Phase 3e">Forms</span>
          <span title="Coming in Phase 3f">Submissions</span>
          <span title="Coming in Phase 3g">Users</span>
        </nav>
        <span className="muted">{user.name}</span>
        <form method="post" action="/auth/logout">
          <button className="button secondary" type="submit">
            Sign out
          </button>
        </form>
      </header>
      <main className="content">{children}</main>
    </>
  );
}
