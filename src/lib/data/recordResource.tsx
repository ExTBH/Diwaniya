/**
 * `createRecordResource` — the single-row sibling of `createListResource`, for
 * detail screens (a vote, an event, a request, a member).
 *
 * Same two bugs, same fix, one row instead of many. A detail screen's refetch —
 * after casting a ballot, after an RSVP — used to re-suspend the screen and
 * rebuild the entire card from a fresh object, so a tally going from ٣ to ٤
 * flashed the whole page. Here the fetched row is `reconcile`d into a store
 * keyed on its id, so the record keeps its identity and only the fields that
 * changed notify: the tally text node updates and nothing else moves.
 *
 * Usage:
 * ```tsx
 * const vote = createRecordResource(() => ({ id: params().id }), ({ id }) => fetchVote(id));
 *
 * <vote.Section skeleton={<SkeletonCard />} error={(retry) => <Retry onClick={retry} />}>
 *   <Show when={vote.value()} fallback={<NotFound />}>
 *     {(v) => <Ballot vote={v()} onCast={() => void vote.refresh()} />}
 *   </Show>
 * </vote.Section>
 * ```
 *
 * `value()` is `undefined` until the first load resolves and whenever the fetch
 * resolves nothing — i.e. after `<Section>` has revealed its children, undefined
 * means "no such row", which is what the `fallback` is for.
 */
import { createResource, untrack, type Accessor } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { createSection, type SectionComponent, type SyncComponent } from './section';

export interface RecordOptions<T> {
  /** The identity column reconcile keys on — a different id REPLACES the record. */
  key?: keyof T & string;
  /** A background refresh failed; the record on screen is kept. See ListOptions. */
  onRefreshError?: (error: unknown) => void;
}

export interface RecordResource<T> {
  /** The record, reconciled in place. Reactive per field. */
  value: Accessor<T | undefined>;
  /** A fetch is in flight (first load, refresh, or a source change). */
  loading: Accessor<boolean>;
  /**
   * A fetch is in flight for a DIFFERENT source key than the record on screen
   * came from — the held record is the wrong ROW, not just a beat behind. See
   * ListResource.stale.
   */
  stale: Accessor<boolean>;
  /** Re-run the fetch and reconcile it in. Never re-suspends the section. */
  refresh: () => Promise<void>;
  /** Merge `changes` into the record — only the changed fields notify. */
  patch: (changes: Partial<T>) => void;
  /** <Suspense> + <ErrorBoundary> + the resource read. See ./section.tsx. */
  Section: SectionComponent;
  /**
   * Renders nothing; loads this record under ANOTHER resource's Section — for
   * the common case of a config singleton read inside a list's section. A record
   * whose Section (or Sync) is never rendered never syncs.
   */
  Sync: SyncComponent;
}

export function createRecordResource<T extends object>(
  fetcher: () => Promise<T | null>,
  options?: RecordOptions<T>,
): RecordResource<T>;
export function createRecordResource<T extends object, S>(
  source: Accessor<S | null | undefined | false>,
  fetcher: (source: S) => Promise<T | null>,
  options?: RecordOptions<T>,
): RecordResource<T>;
export function createRecordResource<T extends object, S>(
  a: Accessor<S | null | undefined | false> | (() => Promise<T | null>),
  b?: ((source: S) => Promise<T | null>) | RecordOptions<T>,
  c?: RecordOptions<T>,
): RecordResource<T> {
  const sourced = typeof b === 'function';
  const source = (sourced ? a : () => true) as Accessor<S | null | undefined | false>;
  const fetcher = (sourced ? b : a) as (source: S) => Promise<T | null>;
  const options = (sourced ? c : b) ?? {};
  const key = (options.key ?? 'id') as keyof T & string;

  const [data, { refetch }] = createResource<T | null, S>(source, (value) => fetcher(value));
  const [held, setHeld] = createStore<{ value: T | null }>({ value: null });

  /** Have we ever held the record? Decides who owns a failure — see `sync`. */
  let seeded = false;
  /** The source key the held record came from — see `stale`. */
  let heldSource: S | null | undefined | false;

  const sync = (): void => {
    let next: T | null | undefined;
    try {
      // `.latest` only — see the long note in listResource's `sync`: it suspends
      // the section for the FIRST load and never re-registers after that, while
      // a single `data()` would leave a registration behind and flash the
      // skeleton on the next refresh.
      next = data.latest;
    } catch (error) {
      if (!seeded) throw error;
      options.onRefreshError?.(error);
      return;
    }
    // undefined = nothing fetched yet (null/false source). null = fetched, no row.
    if (next === undefined) return;
    seeded = true;
    heldSource = untrack(source);
    setHeld('value', reconcile(next, { key }));
  };

  return {
    value: () => held.value ?? undefined,
    loading: () => data.loading,
    stale: () => data.loading && !Object.is(heldSource, source()),
    refresh: async () => {
      await refetch();
    },
    patch: (changes) => {
      setHeld('value', (previous) => (previous ? { ...previous, ...changes } : previous));
    },
    ...createSection(sync, async () => {
      await refetch();
    }),
  };
}
