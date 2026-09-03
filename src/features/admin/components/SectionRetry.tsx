/**
 * SectionRetry — inline retry surface for an admin section whose resource failed
 * to load. Warm Bahraini copy + a secondary retry button wired to the
 * Section retry.
 */
import { Inbox } from 'lucide-solid';
import type { Component } from 'solid-js';
import { Button, EmptyState } from '~/components/ui';

export const SectionRetry: Component<{ retry: () => void }> = (props) => (
  <EmptyState
    icon={Inbox}
    title="ما قدرنا نجيب البيانات"
    description="صار خطأ بسيط — جرّب مرة ثانية."
    action={
      <Button variant="secondary" onClick={() => props.retry()}>
        إعادة المحاولة
      </Button>
    }
  />
);
