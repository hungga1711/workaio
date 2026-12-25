"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./client";
import { fold } from "./fold";
import { useDirectory, type Person } from "./people";

/**
 * Finding people in a workspace larger than the directory's first page (the shell ships 300 names). Every people
 * picker goes through here: what the page already holds answers at once, and in a large workspace the server is asked
 * as the person types (`identity/members/search`), a moment after the last keystroke, dropping the answer to a query
 * that has since changed.
 */

/** Long enough that a word typed at speed is one request, short enough to feel immediate. */
export const SEARCH_DELAY_MS = 200;
const SEARCH_LIMIT = 20;

/** Does this person match what was typed? Name, chosen nickname or e-mail, ignoring case and accents ("hung" finds "Hưng"). */
export function matchesPerson(p: Pick<Person, "displayName" | "nickname" | "email">, query: string): boolean {
  const q = fold(query.trim());
  return !q || fold(p.displayName).includes(q) || (!!p.nickname && fold(p.nickname).includes(q)) || (!!p.email && fold(p.email).startsWith(q));
}

/** Several lists as one, each person once, in the order first seen. */
export function mergePeople(...lists: readonly Person[][]): Person[] {
  const seen = new Map<string, Person>();
  for (const list of lists) for (const p of list) if (!seen.has(p.userId)) seen.set(p.userId, p);
  return [...seen.values()];
}

/**
 * What a picker lists: the people already chosen first when nothing is typed (so a choice made from a search, or
 * someone beyond the first page, is still there to see and to untick), then who is on hand; with a query, who matches.
 */
export function pickerPeople(input: { query: string; selected: Person[]; onHand: Person[]; found: Person[] }): Person[] {
  if (!input.query.trim()) return mergePeople(input.selected, input.onHand);
  return mergePeople(
    input.onHand.filter((p) => matchesPerson(p, input.query)),
    input.found,
  );
}

export interface PeopleSearcher {
  /** Ask for a query; an empty one answers at once with nobody and cancels what was in flight. */
  search: (query: string) => void;
  cancel: () => void;
}

/**
 * The debounce and cancel logic on its own (no React), so it can be tested: one request per pause in typing, the
 * previous one aborted, and never an older answer after a newer question.
 */
export function createPeopleSearcher(opts: {
  fetch: (query: string, signal: AbortSignal) => Promise<Person[]>;
  onResult: (query: string, people: Person[]) => void;
  onPending?: (pending: boolean) => void;
  delayMs?: number;
}): PeopleSearcher {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let flight: AbortController | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    flight?.abort();
    flight = null;
  };
  return {
    cancel: stop,
    search(raw) {
      const query = raw.trim();
      stop();
      if (!query) {
        opts.onPending?.(false);
        opts.onResult("", []);
        return;
      }
      opts.onPending?.(true);
      timer = setTimeout(() => {
        timer = null;
        const mine = new AbortController();
        flight = mine;
        const settle = (people: Person[]) => {
          // Aborted, or replaced by a newer question: this answer is no longer wanted.
          if (mine.signal.aborted || flight !== mine) return;
          flight = null;
          opts.onPending?.(false);
          opts.onResult(query, people);
        };
        // A failed search leaves what the page already had (the local matches), not an error in a dropdown.
        opts.fetch(query, mine.signal).then(settle, () => settle([]));
      }, opts.delayMs ?? SEARCH_DELAY_MS);
    },
  };
}

const searchMembers = (query: string, signal: AbortSignal) =>
  api<{ members: Person[] }>(`identity/members/search?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT}`, { signal }).then((r) => r.members);

/**
 * People matching `query`: from the directory on the page, plus (when the workspace is larger than that page) the
 * server's matches once they arrive. `remote` says whether the server is being asked at all; `pending` that an answer
 * is still on its way. With no query it returns the people on hand.
 */
export function usePeopleSearch(query: string, opts: { enabled?: boolean } = {}): { people: Person[]; pending: boolean; remote: boolean } {
  const dir = useDirectory();
  const enabled = opts.enabled !== false;
  const remote = enabled && !dir.complete;
  const [found, setFound] = useState<{ query: string; people: Person[] }>({ query: "", people: [] });
  const [pending, setPending] = useState(false);
  const remember = useRef(dir.remember);
  remember.current = dir.remember;
  const searcher = useMemo(
    () =>
      createPeopleSearcher({
        fetch: searchMembers,
        onPending: setPending,
        onResult: (q, people) => {
          // Their names and photos now resolve anywhere (the chosen person's chip, a mention just inserted).
          remember.current(people);
          setFound({ query: q, people });
        },
      }),
    [],
  );
  const q = query.trim();
  useEffect(() => {
    if (remote) searcher.search(q);
    return () => searcher.cancel();
  }, [q, remote, searcher]);
  const people = useMemo(() => {
    if (!enabled) return [];
    // Between keystrokes the last answer still shows where it still matches, so the list does not blink empty.
    const kept = found.query === q ? found.people : found.people.filter((p) => matchesPerson(p, q));
    return pickerPeople({ query: q, selected: [], onHand: dir.people, found: remote ? kept : [] });
  }, [enabled, remote, q, found, dir.people]);
  return { people, pending: remote && pending && !!q, remote };
}

/** The shape of `components/ui/Picker`'s option, repeated here so lib/ does not import a component. */
export interface PersonOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
  keywords?: string;
  group?: string;
}

/**
 * Options for a `<Picker>` that chooses a person: `lead` rows ("Nobody", "Me") stay on top, then the chosen people,
 * then the directory; spread `picker` into the Picker. In a workspace that fits on the page the Picker filters as it
 * always did; in a larger one typing asks the server.
 */
export interface PeopleOptions {
  /** The current value(s), so the chosen person is listed (and named on the trigger) even beyond the first page. */
  selected?: readonly (string | null | undefined)[] | undefined;
  /** Rows above the people ("Nobody", departments…). */
  lead?: PersonOption[] | undefined;
  include?: ((p: Person) => boolean) | undefined;
  /** How a person reads as an option (default: their name, found by e-mail too). */
  option?: ((p: Person) => PersonOption) | undefined;
  /** Lower first (me, then the project's people…); equal ranks keep the directory's order. */
  rank?: ((p: Person) => number) | undefined;
}

export function usePeopleOptions(opts: PeopleOptions): { picker: { options: PersonOption[]; onQuery?: (q: string) => void; loading?: boolean } } {
  const dir = useDirectory();
  const [query, setQuery] = useState("");
  const { people, pending, remote } = usePeopleSearch(query);
  const onQuery = useCallback((q: string) => setQuery(q), []);
  const { selected, lead, include, option, rank } = opts;
  const chosen = (selected ?? []).filter((id): id is string => !!id);
  const options = [
    ...(query.trim() && remote ? (lead ?? []).filter((o) => fold(o.label).includes(fold(query.trim()))) : (lead ?? [])),
    ...pickerPeople({
      query: remote ? query : "",
      // Someone not on the page yet reads "Member" for the instant their name is being fetched (dir.name asks for it).
      selected: chosen.filter((id) => !id.startsWith("agent:") && id !== "system").map((id) => dir.byId.get(id) ?? { userId: id, displayName: dir.name(id) }),
      onHand: dir.people,
      found: people,
    })
      // Someone who has left is offered only while they are still the value (a task's assignee), never as a new choice.
      .filter((p) => (p.status !== "disabled" || chosen.includes(p.userId)) && (!include || include(p)))
      .map((p, i) => ({ p, i }))
      .sort((a, b) => (rank ? rank(a.p) - rank(b.p) : 0) || a.i - b.i)
      .map((x) => x.p)
      .map((p) => (option ? option(p) : { value: p.userId, label: p.displayName, ...(p.email ? { keywords: p.email } : {}) })),
  ];
  return { picker: remote ? { options, onQuery, loading: pending } : { options } };
}
