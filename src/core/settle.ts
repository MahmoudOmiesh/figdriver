/** Checks the pending items until all are ready or none becomes ready for `patience` ms, and returns those left. */
export async function settle<T>(
  items: readonly T[],
  areReady: (pending: readonly T[]) => Promise<readonly boolean[]>,
  patience: number,
  clock: { now: () => number; sleep: (ms: number) => Promise<void> },
): Promise<T[]> {
  let pending = [...items];
  let progressed = clock.now();

  while (pending.length) {
    const ready = await areReady(pending);
    const left = pending.filter((_, i) => !ready[i]);

    if (left.length < pending.length) progressed = clock.now();
    else if (clock.now() - progressed >= patience) break;
    pending = left;

    if (pending.length) await clock.sleep(100);
  }

  return pending;
}
