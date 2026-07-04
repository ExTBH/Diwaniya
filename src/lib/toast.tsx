/**
 * Toast API — transient overlay feedback that DOESN'T shift page layout (unlike
 * an inline banner). A thin wrapper over Kobalte's `toaster`, so any screen can
 * fire one. Each toast is a two-line card: a bold title + an optional detail
 * line: `toast.success('تم الدفع 🎉', 'نصيبك وصل الصندوق')`,
 * `toast.error('…', '…')`, or `toast.show('…', 'info', '…')`.
 *
 * The visual stack is the <Toaster> (Kobalte Toast.Region), mounted once at the
 * app root; each toast renders as a styled `DiwaniyaToast`. Toasts auto-dismiss
 * (errors linger a touch longer); tapping or swiping one up closes it early.
 */
import { toaster } from '@kobalte/core/toast';
import { DiwaniyaToast, type ToastVariant } from '~/components/ui/Toaster';

export type { ToastVariant };

// Errors stay a beat longer so they can be read; success/info clear quickly.
const DURATION: Record<ToastVariant, number> = {
  success: 3500,
  info: 3500,
  error: 5000,
};

function push(title: string, variant: ToastVariant, message?: string): number {
  return toaster.show((props) => (
    <DiwaniyaToast
      toastId={props.toastId}
      title={title}
      message={message}
      variant={variant}
      duration={DURATION[variant]}
    />
  ));
}

export const toast = {
  show: (title: string, variant: ToastVariant = 'info', message?: string): number =>
    push(title, variant, message),
  success: (title: string, message?: string): number => push(title, 'success', message),
  error: (title: string, message?: string): number => push(title, 'error', message),
  dismiss: (id: number): void => {
    toaster.dismiss(id);
  },
  clear: (): void => {
    toaster.clear();
  },
};
