/**
 * AvatarPhoto — the hero avatar on a profile screen, tappable to see the photo big.
 *
 * Sibling of <MemberAvatar>: that one is a LINK (tap => /members/$id) and is what
 * list rows and attendee stacks use. This one is for the screens where the picture
 * is the subject rather than a way to somewhere else — the member profile hero and
 * your own profile hero — so the tap opens the design-system <PhotoViewer>.
 *
 * With no photo the avatar is just initials on a gradient: there is nothing to open,
 * so it renders the bare <Avatar> — no button, no pointer, nothing announced.
 *
 * The viewer is its own async chunk, mounted only once the photo has been opened.
 * `src` is the persisted long-lived signed url off `profiles.avatar_url`, passed
 * straight through — nothing here mints a signed url.
 */
import type { Component } from 'solid-js';
import { Show, Suspense, createSignal, lazy } from 'solid-js';
import { Avatar, type AvatarProps } from '~/components/ui';

const PhotoViewer = lazy(() =>
  import('~/components/ui/PhotoViewer').then((m) => ({ default: m.PhotoViewer })),
);

export interface AvatarPhotoProps extends AvatarProps {
  /** Member name for the accessible label ("صورة {name}"); falls back to alt. */
  name?: string;
}

export const AvatarPhoto: Component<AvatarPhotoProps> = (props) => {
  const [open, setOpen] = createSignal(false);
  // Latches on the first open so the chunk is fetched on demand, yet the viewer
  // stays mounted through its close animation.
  const [mounted, setMounted] = createSignal(false);

  const label = (): string => {
    const who = props.name ?? props.alt;
    return who ? `صورة ${who}` : 'صورة العضو';
  };

  return (
    <Show
      when={props.src}
      fallback={
        <Avatar
          size={props.size}
          initials={props.initials}
          alt={props.alt}
          ring={props.ring}
          class={props.class}
        />
      }
    >
      {(src) => (
        <>
          <button
            type="button"
            aria-label={label()}
            onClick={() => {
              setMounted(true);
              setOpen(true);
            }}
            class="inline-flex shrink-0 rounded-full transition-transform active:scale-[0.95]"
          >
            <Avatar
              size={props.size}
              initials={props.initials}
              src={src()}
              alt={props.alt}
              ring={props.ring}
              class={props.class}
            />
          </button>

          <Show when={mounted()}>
            <Suspense fallback={null}>
              <PhotoViewer open={open()} onOpenChange={setOpen} src={src()} alt={label()} />
            </Suspense>
          </Show>
        </>
      )}
    </Show>
  );
};
