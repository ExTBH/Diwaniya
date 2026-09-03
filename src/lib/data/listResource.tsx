/**
 * `createListResource` — a list read from Supabase that updates ONE ROW at a time.
 *
 * The problem it replaces. A plain `createResource` + `<For each={rows()}>` has
 * two failure modes, and this app had both on nearly every list screen:
 *
 *  1. **The whole section (or page) flashes back to skeletons.** Reading a
 *     resource inside <Suspense> re-registers with that boundary whenever the
 *     fetch is in flight — so `refetch()` after deleting one row, or bumping a
 *     version signal used as the resource SOURCE, swapped the entire list for the
 *     skeleton and rebuilt it. To change one row.
 *  2. **Every row is destroyed and rebuilt.** `<For>` is keyed by REFERENCE, and
 *     a fetch returns brand-new objects, so even a flash-free refetch threw away
 *     every row's DOM (and any local state inside it) to apply a one-field diff.
 *
 * How this fixes both. The fetched rows are written into a `createStore` through
 * `reconcile({ key })`, so a refetch is a keyed DIFF: rows that still exist keep
 * their identity (no DOM churn — `<For>` never sees a new reference), and only
 * the fields that actually changed notify. And the resource is read as `.latest`
 * once it has resolved, which returns the held value WITHOUT re-registering with
 * Suspense — so a refresh never re-suspends. The skeleton is for the first load;
 * after that the list stays on screen and mutates in place.
 *
 * Derived memos keep working and get finer for free: `[...rows()].sort(cmp)` and
 * `rows().filter(f)` track the fields the comparator/predicate touch, so a field
 * change that can't affect the order or the grouping doesn't re-run them — it
 * just updates the one text node that reads it.
 *
 * Usage:
 * ```tsx
 * const votes = createListResource(() => auth.user()?.id ?? null, fetchVotes);
 *
 * <votes.Section skeleton={<SkeletonCard />} error={(retry) => <Retry onClick={retry} />}>
 *   <For each={sorted()}>{(vote) => <VoteCard vote={vote} />}</For>
 * </votes.Section>
 * ```
 * A mutation then does the small thing: `votes.remove(id)` after a delete,
 * `votes.patch(id, { status: 'closed' })` after a status write, and
 * `votes.refresh()` only when the SERVER derives something the client can't
 * reproduce (roll-up counts, a threshold promotion, an ordering change).
 *
 * `<Section>` is mandatory, not decoration: it is what makes the read suspend the
 * section instead of the route (see ./section.tsx). A list whose Section is never
 * rendered never syncs.
 */
import { createResource, untrack, type Accessor } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { createSection, type SectionComponent, type SyncComponent } from './section';

export interface ListOptions<T> {
  /** The stable identity column reconcile keys on. Defaults to `id`. */
  key?: keyof T & string;
  /**
   * A BACKGROUND refresh failed. The rows already on screen are kept (the screen
   * doesn't collapse into an error because a silent re-poll lost the network);
   * this is the hook for a toast. A FIRST-load failure is thrown instead, so
   * `<Section>` can offer its retry.
   */
  onRefreshError?: (error: unknown) => void;
}

export interface ListResource<T> {
  /** The rows, newest fetch reconciled in place. Reactive per row, per field. */
  rows: Accessor<readonly T[]>;
  /** A fetch is in flight (first load, refresh, or a source change). */
  loading: Accessor<boolean>;
  /**
   * A fetch is in flight for a DIFFERENT source key than the rows on screen
   * came from — i.e. the rows are the wrong month / the wrong member, not just
   * a beat behind. A refresh of the SAME key is never stale.
   *
   * Only a keyed list needs this: `<Show when={!list.stale()} fallback={skeleton}>`
   * puts the skeleton back for a month step (where holding the previous month's
   * numbers under the new month's heading would be a lie) while leaving an
   * in-place refresh flash-free.
   */
  stale: Accessor<boolean>;
  /** Re-run the fetch and reconcile it in. Never re-suspends the section. */
  refresh: () => Promise<void>;
  /** Merge `changes` into one row — only the changed fields notify. */
  patch: (id: string, changes: Partial<T>) => void;
  /** Drop one row — only its DOM node goes. */
  remove: (id: string) => void;
  /** Insert a row locally (default at the head, where new rows land). */
  add: (row: T, where?: 'start' | 'end') => void;
  /** <Suspense> + <ErrorBoundary> + the resource read. See ./section.tsx. */
  Section: SectionComponent;
  /**
   * Renders nothing; loads this list under ANOTHER resource's Section. Mount it
   * there when two resources share one skeleton — a list whose Section (or Sync)
   * is never rendered never syncs.
   */
  Sync: SyncComponent;
}

export function createListResource<T extends object>(
  fetcher: () => Promise<T[]>,
  options?: ListOptions<T>,
): ListResource<T>;
export function createListResource<T extends object, S>(
  source: Accessor<S | null | undefined | false>,
  fetcher: (source: S) => Promise<T[]>,
  options?: ListOptions<T>,
): ListResource<T>;
export function createListResource<T extends object, S>(
  a: Accessor<S | null | undefined | false> | (() => Promise<T[]>),
  b?: ((source: S) => Promise<T[]>) | ListOptions<T>,
  c?: ListOptions<T>,
): ListResource<T> {
  const sourced = typeof b === 'function';
  const source = (sourced ? a : () => true) as Accessor<S | null | undefined | false>;
  const fetcher = (sourced ? b : a) as (source: S) => Promise<T[]>;
  const options = (sourced ? c : b) ?? {};
  const key = (options.key ?? 'id') as keyof T & string;

  const [data, { refetch }] = createResource<T[], S>(source, (value) => fetcher(value));
  const [rows, setRows] = createStore<T[]>([]);

  /** Have we ever held real rows? Decides who owns a failure — see `sync`. */
  let seeded = false;
  /** The source key the held rows came from — see `stale`. */
  let rowsSource: S | null | undefined | false;

  const sync = (): void => {
    let next: T[] | undefined;
    try {
      // ALWAYS `.latest`, never `data()`. While the resource is unresolved
      // `.latest` reads through `read()`, which registers this computation with
      // the section's Suspense — the first load shows the skeleton. Once it has
      // resolved, `.latest` returns the held value without going through
      // `read()` again, so a refresh can't re-suspend.
      //
      // Calling `data()` after that would: `read()` leaves behind a PERSISTENT
      // inner computation subscribed to the fetch, which increments the
      // Suspense count on the next load whatever we read afterwards. One stray
      // `data()` = one skeleton flash on the next refresh.
      next = data.latest;
    } catch (error) {
      // Before we hold anything, a failure IS the section: throw it at the
      // ErrorBoundary, which offers the retry. After that, keep the rows on
      // screen — they're still the truest thing we have — and report.
      if (!seeded) throw error;
      options.onRefreshError?.(error);
      return;
    }
    // A null/false source (no signed-in user yet) simply hasn't fetched.
    if (!next) return;
    seeded = true;
    rowsSource = untrack(source);
    setRows(reconcile(next, { key }));
  };

  /** The raw array behind the store — safe to filter/spread and hand to reconcile. */
  const raw = (): T[] => unwrap(rows);

  /** Local edits go through the same keyed diff, so identity is preserved. */
  const write = (next: T[]): void => {
    setRows(reconcile(next, { key }));
  };

  return {
    rows: () => rows,
    loading: () => data.loading,
    stale: () => data.loading && !Object.is(rowsSource, source()),
    refresh: async () => {
      await refetch();
    },
    patch: (id, changes) => {
      const index = raw().findIndex((row) => row[key] === id);
      if (index < 0) return;
      // An object value at a path MERGES into the row (mergeStoreNode), so the
      // row object — and its DOM — survives; identical fields don't even notify.
      setRows(index, (previous) => ({ ...previous, ...changes }));
    },
    remove: (id) => {
      write(raw().filter((row) => row[key] !== id));
    },
    add: (row, where = 'start') => {
      write(where === 'start' ? [row, ...raw()] : [...raw(), row]);
    },
    ...createSection(sync, async () => {
      await refetch();
    }),
  };
}
