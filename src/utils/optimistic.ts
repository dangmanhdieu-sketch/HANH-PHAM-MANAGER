import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Optimistic overlay for a list of records.
 *
 * An approval updates the row on screen immediately, then sends the request.
 * When the server answers, its version of the record (which may include
 * recomputed amounts) replaces the optimistic patch; if the request fails the
 * row goes back to what it was and the error is re-thrown for the caller to
 * show. When fresh data for the whole list arrives, patches that are no longer
 * in flight are dropped, so the server always has the last word.
 */
export function useOptimisticList<T>(source: T[], getId: (item: T) => string) {
  const [overrides, setOverrides] = useState<Record<string, Partial<T>>>({});
  const pendingRef = useRef(new Set<string>());
  const getIdRef = useRef(getId);
  getIdRef.current = getId;

  useEffect(() => {
    setOverrides((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      const next: Record<string, Partial<T>> = {};
      for (const id of ids) if (pendingRef.current.has(id)) next[id] = prev[id];
      return Object.keys(next).length === ids.length ? prev : next;
    });
  }, [source]);

  const list = useMemo(() => {
    if (Object.keys(overrides).length === 0) return source;
    return source.map((item) => {
      const patch = overrides[getIdRef.current(item)];
      return patch ? { ...item, ...patch } : item;
    });
  }, [source, overrides]);

  const run = useCallback(async <R,>(
    id: string,
    optimisticPatch: Partial<T>,
    request: () => Promise<R>,
    confirmedPatch?: (result: R) => Partial<T> | undefined | null
  ): Promise<R> => {
    pendingRef.current.add(id);
    setOverrides((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...optimisticPatch } }));
    try {
      const result = await request();
      const confirmed = confirmedPatch?.(result);
      if (confirmed) setOverrides((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...confirmed } }));
      return result;
    } catch (error) {
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      throw error;
    } finally {
      pendingRef.current.delete(id);
    }
  }, []);

  return { list, run };
}
