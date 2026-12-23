import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

/** Current time, ticking once a second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/**
 * Follow new content while the reader is at the bottom, and leave them alone
 * once they have scrolled up to read something.
 */
export function useStickToBottom<T extends HTMLElement>(content: unknown) {
  const ref = useRef<T>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    // Only scrolling up lets go; the content also grows and rewraps by itself.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) pinned.current = true;
    else if (el.scrollTop < lastTop.current) pinned.current = false;
    lastTop.current = el.scrollTop;
    setAway(!pinned.current);
  }, []);

  const toBottom = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    pinned.current = true;
    setAway(false);
    el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    if (pinned.current && ref.current) {
      ref.current.scrollTop = ref.current.scrollHeight;
    }
  }, [content]);

  // The box itself also changes size: window, panels, a growing composer.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return { ref, onScroll, away, toBottom };
}

/** A number remembered between visits, such as a panel size. */
export function useStoredNumber(
  key: string,
  initial: number
): [number, (n: number) => void] {
  const [value, setValue] = useState(() => {
    try {
      return Number(localStorage.getItem(key)) || initial;
    } catch {
      return initial;
    }
  });
  const store = useCallback(
    (n: number) => {
      setValue(n);
      try {
        localStorage.setItem(key, String(Math.round(n)));
      } catch {
        // private mode
      }
    },
    [key]
  );
  return [value, store];
}
