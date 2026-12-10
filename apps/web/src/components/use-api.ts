"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Loads data with `load` whenever `key` changes (null = don't load), and again
 * every `refreshMs` while the tab is visible. Keeps the last data while reloading.
 */
export function useApi<T>(
  key: string | null,
  load: () => Promise<T>,
  refreshMs?: number,
): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const loadRef = useRef(load);
  loadRef.current = load;
  const generation = useRef(0);

  const run = useCallback(() => {
    if (key === null) return;
    const mine = ++generation.current;
    setLoading(true);
    loadRef
      .current()
      .then((value) => {
        if (mine !== generation.current) return;
        setData(value);
        setError(null);
      })
      .catch((e: unknown) => {
        if (mine !== generation.current) return;
        setError(e instanceof Error ? e.message : "Something went wrong");
      })
      .finally(() => mine === generation.current && setLoading(false));
  }, [key]);

  useEffect(() => {
    setData(null);
    setError(null);
    if (key === null) {
      generation.current++;
      setLoading(false);
      return;
    }
    run();
    if (!refreshMs) return;
    const timer = setInterval(() => document.visibilityState === "visible" && run(), refreshMs);
    return () => clearInterval(timer);
  }, [key, run, refreshMs]);

  return { data, error, loading, reload: run };
}
