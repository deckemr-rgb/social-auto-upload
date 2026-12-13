import { AsyncLocalStorage } from "node:async_hooks";

/** Lama satu langkah unggah, mis. { name: "Mengunggah file", ms: 4200 }. */
export interface StepTiming {
  name: string;
  ms: number;
}

interface Timer {
  current: { name: string; at: number } | null;
  steps: StepTiming[];
  onStep?: (name: string) => void;
}

const store = new AsyncLocalStorage<Timer>();

/**
 * Tandai awal langkah baru (langkah sebelumnya otomatis selesai). Aman dipanggil di mana saja:
 * di luar `timeSteps` (mis. saat membaca insight) tidak melakukan apa-apa.
 */
export function step(name: string) {
  const t = store.getStore();
  if (!t) return;
  const now = Date.now();
  if (t.current) t.steps.push({ name: t.current.name, ms: now - t.current.at });
  t.current = { name, at: now };
  t.onStep?.(name);
}

/** Jalankan `fn` sambil mencatat lama tiap langkah. `steps` tetap terisi walau `fn` gagal. */
export function timeSteps(onStep?: (name: string) => void) {
  const timer: Timer = { current: null, steps: [], onStep };
  return {
    run: <T>(fn: () => Promise<T>) => store.run(timer, fn),
    /** Tutup langkah terakhir dan kembalikan seluruh catatan. */
    finish(): StepTiming[] {
      if (timer.current) timer.steps.push({ name: timer.current.name, ms: Date.now() - timer.current.at });
      timer.current = null;
      // langkah yang sama berturut-turut digabung
      return timer.steps.reduce<StepTiming[]>((acc, s) => {
        const last = acc[acc.length - 1];
        if (last?.name === s.name) last.ms += s.ms;
        else acc.push({ ...s });
        return acc;
      }, []);
    },
  };
}
