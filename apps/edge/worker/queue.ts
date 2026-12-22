import type { LocalStore, StoreResult } from "../store/index.js";
import type { LocalSnapshot } from "../../../packages/core/index.js";

export class Fault extends Error {
  constructor(readonly result: { code: string }) { super(result.code); }
}

export function failure(error: unknown) {
  return error instanceof Fault ? error.result : { code: "WRITE_UNKNOWN" };
}

export class Queue {
  private tail = Promise.resolve();
  // A claim being prepared cannot survive an intervening period of uncertainty.
  epoch = 0;
  constructor(private readonly store: Pick<LocalStore, "initialize" | "read" | "commit">) {}

  run<T>(job: () => Promise<T>): Promise<T> {
    const work = this.tail.then(job);
    this.tail = work.then(() => undefined, () => undefined);
    return work;
  }

  private async checked(pending: Promise<StoreResult>) {
    const result = await pending.catch(() => ({ code: "WRITE_UNKNOWN" as const }));
    if ("snapshot" in result) return result;
    if (["WRITE_UNKNOWN", "CLOCK_ERROR", "CORRUPT", "UNINITIALIZED", "UNSUPPORTED_VERSION"].includes(result.code))
      this.epoch++;
    throw new Fault(result);
  }

  async read() { return (await this.checked(this.store.read())).snapshot; }
  async install() { return this.checked(this.store.initialize(crypto.randomUUID())); }
  async write(s: LocalSnapshot, change: Parameters<LocalStore["commit"]>[1]) {
    return this.checked(this.store.commit(s, change));
  }
}

export async function limit<T>(pending: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([pending, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("TIMEOUT")), ms);
    })]);
  } finally { clearTimeout(timer); }
}
