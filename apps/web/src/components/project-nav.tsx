'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useT } from '../i18n/client';

export interface NavItem {
  href: string;
  label: string;
}

/**
 * A project's menu: down the side on wide screens; behind a "☰ Menu" button
 * on narrow ones (phones), closing again once a page is chosen. The current
 * section is marked for screen readers too (aria-current).
 */
export function ProjectNav({ items }: { items: NavItem[] }) {
  const t = useT();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // A new page: fold the menu away again.
  useEffect(() => setOpen(false), [pathname]);

  // The longest matching link is the current section ("/forms/x" is in Forms).
  const current = items
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div className={`project-nav${open ? ' open' : ''}`}>
      <button
        type="button"
        className="menu-button"
        aria-expanded={open}
        aria-controls="project-sections"
        onClick={() => setOpen((v) => !v)}
      >
        {t.rich('nav.menu', {}, { span: (text) => <span aria-hidden="true">{text}</span> })}
      </button>
      <nav id="project-sections" aria-label={t('nav.projectSections')}>
        {items.map((item) => (
          <Link key={item.href} href={item.href} aria-current={item.href === current ? 'page' : undefined}>
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
