import { createFileRoute } from '@tanstack/solid-router';
import { formatBHD, toArabicDigits } from '~/lib/format';

export const Route = createFileRoute('/')({
  component: Home,
});

function Home() {
  const target = 600;
  const collected = 450;

  return (
    <main class="mx-auto flex max-w-md flex-col gap-4 px-4.5 py-6">
      <header class="flex flex-col gap-1">
        <h1 class="font-heading text-maroon text-3xl font-bold">الديوانية</h1>
        <p class="text-ink-soft text-sm">هلا والله، شلونكم 👋</p>
      </header>

      <section class="rounded-raised bg-maroon text-on-maroon flex flex-col gap-3 p-5 shadow-lg">
        <span class="text-gold-soft text-sm">صندوق الشهر</span>
        <span class="num text-4xl font-bold">{formatBHD(collected)}</span>
        <div class="rounded-pill h-2.25 overflow-hidden bg-black/25">
          <div
            class="rounded-pill h-full"
            style={{
              width: `${String((collected / target) * 100)}%`,
              background: 'linear-gradient(90deg,#d99a3c,#e8c79a)',
            }}
          />
        </div>
        <span class="text-gold-soft num text-xs">
          الهدف {formatBHD(target)} · باقي {toArabicDigits(target - collected)}
        </span>
      </section>
    </main>
  );
}
