"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { appendPage, type Page } from "@/lib/paged";

export type MoreState = "idle" | "loading" | "failed";

export interface Paged<T> {
  items: T[];
  /** For changes made on this screen (a row removed, edited, added on top). */
  setItems: Dispatch<SetStateAction<T[]>>;
  hasMore: boolean;
  state: MoreState;
  /** Fetches the next page; a call while one is on its way, or with nothing left, does nothing. */
  loadMore: () => void;
  /** Starts over from a page read some other way (a refresh, a filter the caller fetched). */
  reset: (page: Page<T>) => void;
}

/**
 * A list read a page at a time: the first page comes from the server render, the next ones through `fetchPage`
 * as the reader nears the end (`MoreRows` under the rows) or asks for them.
 *
 * `resetKey` names what the list is of (a filter, a folder, the first row's id): when it changes, the pages
 * fetched for the old one are dropped and `initial` shows again; an answer still on its way for the old one is
 * ignored.
 */
export function usePaged<T>(opts: { initial: Page<T>; fetchPage: (cursor: string) => Promise<Page<T>>; keyOf: (item: T) => string; resetKey?: unknown }): Paged<T> {
  const { initial, fetchPage, keyOf, resetKey } = opts;
  const [items, setItems] = useState<T[]>(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [state, setState] = useState<MoreState>("idle");
  // Which list an answer belongs to; bumped on every reset.
  const run = useRef(0);
  const busy = useRef(false);
  const latest = useRef({ fetchPage, keyOf, initial });
  latest.current = { fetchPage, keyOf, initial };

  const reset = useCallback((page: Page<T>) => {
    run.current++;
    busy.current = false;
    setItems(page.items);
    setCursor(page.nextCursor);
    setState("idle");
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    reset(latest.current.initial);
  }, [resetKey, reset]);

  const loadMore = useCallback(() => {
    if (!cursor || busy.current) return;
    const mine = run.current;
    busy.current = true;
    setState("loading");
    latest.current.fetchPage(cursor).then(
      (page) => {
        if (mine !== run.current) return;
        busy.current = false;
        setItems((have) => appendPage(have, page.items, latest.current.keyOf));
        setCursor(page.nextCursor);
        setState("idle");
      },
      () => {
        if (mine !== run.current) return;
        busy.current = false;
        setState("failed");
      },
    );
  }, [cursor]);

  return { items, setItems, hasMore: cursor !== null, state, loadMore, reset };
}
