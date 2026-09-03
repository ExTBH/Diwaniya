/**
 * The `<Section>` boundary shared by `createListResource` / `createRecordResource`.
 *
 * Every data-reading section in this app owes the same three things (see
 * CLAUDE.md → "UI loading, Suspense & data fetching"): a <Suspense> skeleton, an
 * <ErrorBoundary> with a retry, and a read that registers with THAT boundary and
 * no other. The third one is the subtle part and the reason this module exists.
 *
 * A resource read only suspends the boundary it can SEE — `read()` looks up
 * SuspenseContext from the owner that is reading. Read the resource from the
 * screen component's body (a memo, an effect, a store sync) and the nearest
 * boundary is the ROUTE's, so one row changing re-suspends the whole page. So the
 * read is done here, from `<Sync />`, a nothing-rendering component that lives
 * INSIDE this Suspense — which puts the skeleton exactly where the section is and
 * keeps the rest of the screen on-screen.
 *
 * Retry re-runs the fetch BEFORE resetting the boundary: an errored resource
 * whose boundary is merely reset throws again on the first read (the error is
 * still there), so reset-only retry buttons just re-render the error.
 */
import { ErrorBoundary, Suspense, createComputed, type JSX } from 'solid-js';

export interface SectionProps {
  /** Shown while the FIRST load is in flight — a Boneyard skeleton, per §UI. */
  skeleton: JSX.Element;
  /** Shown when the first load fails; `retry` refetches and clears the error. */
  error: (retry: () => void, error: unknown) => JSX.Element;
  children: JSX.Element;
}

/** The `Section` member of a data resource — one boundary around one section. */
export type SectionComponent = (props: SectionProps) => JSX.Element;

/**
 * The `Sync` member — reads the resource and renders NOTHING.
 *
 * For a SECOND resource that shares another resource's Section: mount it as a
 * child of that Section and this resource loads under the same skeleton and the
 * same retry. Without it the resource never syncs at all, because the read only
 * ever happens inside a Section (which is the whole point — see the note above).
 */
export type SyncComponent = () => null;

/**
 * Build a `<Section>` bound to one resource.
 *
 * @param sync    Reads the resource and writes it into the store. Runs as a
 *                `createComputed` inside the Suspense: pure computations are
 *                what `read()` accepts as suspense subscribers (user effects are
 *                explicitly ignored), and its throw reaches the ErrorBoundary.
 * @param refresh Re-runs the fetch; used by the retry affordance.
 */
export function createSection(
  sync: () => void,
  refresh: () => Promise<void>,
): { Section: SectionComponent; Sync: SyncComponent } {
  const Sync = (): null => {
    createComputed(sync);
    return null;
  };

  const Section: SectionComponent = (props) => (
    <ErrorBoundary
      fallback={(error: unknown, reset) =>
        props.error(() => {
          void refresh();
          reset();
        }, error)
      }
    >
      <Suspense fallback={props.skeleton}>
        <Sync />
        {props.children}
      </Suspense>
    </ErrorBoundary>
  );

  return { Section, Sync };
}
