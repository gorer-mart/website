'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * "Something new arrived" signals for the console sidebar.
 *
 * New means *not yet seen*, tracked by row id rather than by timestamp: an
 * order created as pending and paid ten minutes later still has to surface,
 * and its `created_at` is older than the moment the admin last looked. Ids
 * also sidestep any skew between the browser clock and the database.
 *
 * Seen ids live in localStorage, so the signal is per browser — a convenience
 * for whoever is at this screen, not a shared inbox state. Storage can be
 * missing (private window, blocked site data); everything then still works for
 * the session, it just starts fresh next time.
 *
 * The first time a feed is ever loaded, everything in it is taken as seen.
 * Otherwise a new install of this feature would announce the whole order
 * history as new.
 */

export const ACTIVITY_TABS = ['orders', 'messages', 'reviews', 'customers', 'subscribers'] as const;
export type ActivityTab = (typeof ACTIVITY_TABS)[number];

export type ActivityFeeds = Record<ActivityTab, { id: string }[]>;

const STORAGE_KEY = 'gm-admin-seen-v1';
/** Plenty for "what came in since I last looked", and bounds the storage. */
const MAX_IDS_PER_TAB = 2000;

type SeenState = Partial<Record<ActivityTab, string[]>>;

function readSeen(): SeenState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SeenState) : {};
  } catch {
    return {};
  }
}

function writeSeen(state: SeenState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable; the in-memory state still serves this session.
  }
}

export function useActivitySignals(activeTab: string, feeds: ActivityFeeds, ready: boolean) {
  const [seen, setSeen] = useState<SeenState | null>(null);
  // Rows to tag "New" in the open tab: what was unseen when it was opened,
  // plus anything that arrives while it stays open.
  const [highlight, setHighlight] = useState<Set<string>>(new Set());
  const highlightTab = useRef<string | null>(null);

  // Loaded after mount: localStorage does not exist during server rendering.
  useEffect(() => {
    setSeen(readSeen());
  }, []);

  // First sight of a feed: take everything in it as seen.
  useEffect(() => {
    if (!ready || !seen) return;
    const missing = ACTIVITY_TABS.filter((tab) => !seen[tab]);
    if (missing.length === 0) return;
    const next = { ...seen };
    for (const tab of missing) next[tab] = feeds[tab].map((row) => row.id);
    setSeen(next);
    writeSeen(next);
  }, [ready, seen, feeds]);

  // The open tab absorbs whatever is new in it.
  useEffect(() => {
    if (!ready || !seen) return;
    if (highlightTab.current !== activeTab) {
      highlightTab.current = activeTab;
      setHighlight(new Set());
    }
    if (!(ACTIVITY_TABS as readonly string[]).includes(activeTab)) return;
    const tab = activeTab as ActivityTab;
    const known = new Set(seen[tab] ?? []);
    const fresh = feeds[tab].map((row) => row.id).filter((id) => !known.has(id));
    if (fresh.length === 0) return;

    setHighlight((prev) => new Set([...prev, ...fresh]));
    const next = { ...seen, [tab]: [...fresh, ...(seen[tab] ?? [])].slice(0, MAX_IDS_PER_TAB) };
    setSeen(next);
    writeSeen(next);
  }, [ready, seen, feeds, activeTab]);

  const newCounts = useMemo(() => {
    const counts = {} as Record<ActivityTab, number>;
    for (const tab of ACTIVITY_TABS) {
      const known = new Set(seen?.[tab] ?? []);
      counts[tab] = seen?.[tab] ? feeds[tab].filter((row) => !known.has(row.id)).length : 0;
    }
    return counts;
  }, [seen, feeds]);

  const isNew = useCallback((id: string) => highlight.has(id), [highlight]);

  return { newCounts, isNew };
}

/**
 * Poll `refresh` while the console is open: on an interval while the browser
 * tab is visible, and straight away when the admin comes back to it.
 */
export function usePolling(refresh: () => void, intervalMs: number, enabled: boolean) {
  const latest = useRef(refresh);
  latest.current = refresh;

  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === 'visible') latest.current();
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [enabled, intervalMs]);
}

/** Prefix the browser tab title with the number of new items, e.g. "(3) …". */
export function useTitleBadge(count: number) {
  const base = useRef<string | null>(null);
  useEffect(() => {
    if (base.current === null) base.current = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = count > 0 ? `(${count}) ${base.current}` : base.current;
  }, [count]);
  useEffect(
    () => () => {
      if (base.current !== null) document.title = base.current;
    },
    []
  );
}
