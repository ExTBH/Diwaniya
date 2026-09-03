/**
 * Fine-grained data reads — the two primitives every data-reading screen uses
 * instead of a bare `createResource` + `<Suspense>`:
 *
 *  - `createListResource` — a list whose rows reconcile in place (one row
 *    changes → one row re-renders; no skeleton flash on refresh).
 *  - `createRecordResource` — the same for a single record (detail screens).
 *
 * Both hand back a `<Section>` that owns the section's Suspense skeleton and its
 * ErrorBoundary retry, and — the part that isn't decoration — reads the resource
 * from INSIDE that boundary so a refresh can never suspend the whole route.
 */
export { createListResource, type ListOptions, type ListResource } from './listResource';
export { createRecordResource, type RecordOptions, type RecordResource } from './recordResource';
export type { SectionComponent, SectionProps, SyncComponent } from './section';
