// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoRefresh } from './auto-refresh';

// The component in a simulated browser (jsdom), with a fake clock: no real
// waiting. (The browser test can't show this: with little data the worker
// finishes before the page would ever need to refresh.)

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

// Tells React this is a test environment where act() is used.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('AutoRefresh', () => {
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    refresh.mockClear();
    root = createRoot(document.createElement('div'));
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it('reloads the data every few seconds while something is in progress', () => {
    act(() => root.render(<AutoRefresh active everyMs={3000} />));
    act(() => vi.advanceTimersByTime(2999));
    expect(refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(6000));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('stops once nothing is in progress, and never starts when idle', () => {
    act(() => root.render(<AutoRefresh active everyMs={3000} />));
    act(() => vi.advanceTimersByTime(3000));
    act(() => root.render(<AutoRefresh active={false} everyMs={3000} />));
    act(() => vi.advanceTimersByTime(30_000));
    expect(refresh).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    refresh.mockClear();
    act(() => root.render(<AutoRefresh active={false} />));
    act(() => vi.advanceTimersByTime(60_000));
    expect(refresh).not.toHaveBeenCalled();
  });
});
