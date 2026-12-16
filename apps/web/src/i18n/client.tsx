'use client';

import type { DateStyle } from '@fieldnotes/shared';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { english, makeT, type T } from './translate';

// The same `t` for components that run in the browser. The root layout says
// which language, time zone and date format; useT() gives them to a component.

const Context = createContext<T>(english);

export function I18nProvider({ language, timeZone, dateFormat, children }: DateStyle & { children: ReactNode }) {
  const t = useMemo(() => makeT({ language, timeZone, dateFormat }), [language, timeZone, dateFormat]);
  return <Context.Provider value={t}>{children}</Context.Provider>;
}

export const useT = (): T => useContext(Context);
