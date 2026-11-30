/**
 * Keeps the answers a student selects in step with the server.
 *
 * The server is the only source of truth for grading, so an answer only counts once the server
 * acknowledged it. This class never talks to React or to the network by itself: the caller gives
 * it a `save` function, which makes the rules below easy to test.
 *
 * - `select` records the student's latest intent and saves it. Requests for one question run one
 *   at a time and always send the latest choice, so a fast change of mind cannot land out of order.
 * - A failed save is remembered (and retried a few times by itself when the error is temporary)
 *   instead of being dropped.
 * - `flush` waits for every save in flight, retries the failed ones with the latest choice, and
 *   reports which questions are still not saved. Submitting must not go on if any is left.
 */

export type SaveFailure = { error: unknown; retryable: boolean };

export type SyncSnapshot = {
  /** Questions with a request in flight or waiting for the next one. */
  saving: ReadonlySet<string>;
  /** Questions whose latest choice could not be saved. */
  failed: Readonly<Record<string, SaveFailure>>;
};

export type FlushResult = {
  ok: boolean;
  /** Questions whose latest choice is still not acknowledged by the server. */
  unsaved: string[];
};

export type AnswerSyncOptions<Meta, Result> = {
  /** Sends one answer. Must throw when the server did not accept it. */
  save: (questionId: string, optionId: string | null, meta: Meta | undefined) => Promise<Result>;
  /** Called after the server accepted an answer. */
  onSaved?: (questionId: string, optionId: string | null, result: Result) => void;
  /** Return false for errors that retrying cannot fix (answer locked, time over, exam closed). */
  isRetryable?: (error: unknown) => boolean;
  /** Pauses before the automatic retries of a temporary failure. Empty = no automatic retry. */
  retryDelaysMs?: readonly number[];
  /** What the server already stores: questionId -> option id (null when unanswered). */
  initial?: Readonly<Record<string, string | null>>;
};

type Entry<Meta> = {
  desired: string | null;
  meta: Meta | undefined;
  /** Last value acknowledged by the server; undefined when that is not known (must be sent again). */
  persisted: string | null | undefined;
  failure: SaveFailure | null;
  autoRetries: number;
  timer: ReturnType<typeof setTimeout> | null;
};

const DEFAULT_RETRY_DELAYS_MS = [1_000, 3_000, 8_000] as const;

export class AnswerSync<Meta = undefined, Result = unknown> {
  private readonly entries = new Map<string, Entry<Meta>>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private readonly retryDelays: readonly number[];
  private snapshot: SyncSnapshot = { saving: new Set(), failed: {} };
  private disposed = false;

  constructor(private readonly options: AnswerSyncOptions<Meta, Result>) {
    this.retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    for (const [questionId, optionId] of Object.entries(options.initial ?? {})) {
      this.entries.set(questionId, this.newEntry(optionId));
    }
  }

  // ------------------------------------------------------------- observation

  /** For `useSyncExternalStore`. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Same object until something changes. */
  readonly getSnapshot = (): SyncSnapshot => this.snapshot;

  /** The choice the student made last (what the screen shows). */
  desiredOf(questionId: string): string | null {
    return this.entries.get(questionId)?.desired ?? null;
  }

  /** The choice the server acknowledged last. */
  persistedOf(questionId: string): string | null {
    return this.entries.get(questionId)?.persisted ?? null;
  }

  /** Answers the server acknowledged (questionId -> option id), for the submit integrity check. */
  persistedAnswers(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [questionId, entry] of this.entries) {
      if (entry.persisted) out[questionId] = entry.persisted;
    }
    return out;
  }

  // ----------------------------------------------------------------- actions

  /** Records the latest choice for a question (null clears it) and saves it. */
  select(questionId: string, optionId: string | null, meta?: Meta): Promise<void> {
    const entry = this.entry(questionId);
    entry.desired = optionId;
    entry.meta = meta;
    entry.failure = null;
    entry.autoRetries = 0;
    this.clearTimer(entry);
    return this.pump(questionId);
  }

  /** Retries every failed save whose error is temporary. */
  retryFailed(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const [questionId, entry] of this.entries) {
      if (entry.failure?.retryable) {
        this.clearTimer(entry);
        pending.push(this.pump(questionId));
      }
    }
    return Promise.all(pending).then(() => undefined);
  }

  /**
   * Takes the server's state as the truth (after a reload of the exam): what the student sees
   * and what is saved become the same thing again, and failures are forgotten.
   */
  adopt(serverAnswers: Readonly<Record<string, string | null>>): void {
    for (const [questionId, optionId] of Object.entries(serverAnswers)) {
      const entry = this.entry(questionId);
      this.clearTimer(entry);
      entry.desired = optionId;
      entry.persisted = optionId;
      entry.failure = null;
      entry.autoRetries = 0;
    }
    this.publish();
  }

  /** Forgets what the server was thought to hold for these questions, so the next flush sends them again. */
  markUnsynced(questionIds: readonly string[]): void {
    for (const questionId of questionIds) {
      const entry = this.entry(questionId);
      entry.persisted = undefined;
      entry.failure = null;
      entry.autoRetries = 0;
    }
    this.publish();
  }

  /**
   * Waits for the saves in flight, retries the failed ones with the latest choice, and tells
   * whether everything the student selected is now saved.
   */
  async flush(retryRounds = 2): Promise<FlushResult> {
    for (let round = 0; ; round++) {
      await this.settled();
      const toRetry = [...this.entries].filter(
        ([, entry]) => entry.desired !== entry.persisted && (entry.failure?.retryable ?? true),
      );
      if (toRetry.length === 0 || round >= retryRounds) break;
      await Promise.all(
        toRetry.map(([questionId, entry]) => {
          this.clearTimer(entry);
          return this.pump(questionId);
        }),
      );
    }
    const unsaved = [...this.entries]
      .filter(([, entry]) => entry.desired !== entry.persisted)
      .map(([questionId]) => questionId);
    return { ok: unsaved.length === 0, unsaved };
  }

  /** Allows the automatic retries again (the screen is shown). Pairs with `dispose`. */
  resume(): void {
    this.disposed = false;
  }

  /** Stops the automatic retries (the screen is closing). */
  dispose(): void {
    this.disposed = true;
    for (const entry of this.entries.values()) this.clearTimer(entry);
  }

  // ---------------------------------------------------------------- internals

  private newEntry(persisted: string | null | undefined): Entry<Meta> {
    return { desired: persisted ?? null, meta: undefined, persisted, failure: null, autoRetries: 0, timer: null };
  }

  private entry(questionId: string): Entry<Meta> {
    let entry = this.entries.get(questionId);
    if (!entry) {
      // Unknown to the server's view: nothing saved yet, which is the same as "unanswered".
      entry = this.newEntry(null);
      this.entries.set(questionId, entry);
    }
    return entry;
  }

  private clearTimer(entry: Entry<Meta>) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  private async settled() {
    while (this.running.size > 0) await Promise.all([...this.running.values()]);
  }

  /** One loop per question: sends the latest choice until the server holds it, or a save fails. */
  private pump(questionId: string): Promise<void> {
    const existing = this.running.get(questionId);
    // The running loop looks at `desired` again when its request ends, so it will send the new choice.
    if (existing) return existing;

    // Started in a microtask so that `running` is filled in before the loop can possibly finish.
    const loop = Promise.resolve().then(() => this.runLoop(questionId));
    this.running.set(questionId, loop);
    this.publish();
    return loop;
  }

  private async runLoop(questionId: string): Promise<void> {
    try {
      for (;;) {
        const entry = this.entries.get(questionId);
        if (!entry) return;
        if (entry.desired === entry.persisted) {
          entry.failure = null;
          return;
        }
        const sent = entry.desired;

        let result: Result;
        try {
          result = await this.options.save(questionId, sent, entry.meta);
        } catch (error) {
          // The student changed their mind while this request was failing: send the new choice instead.
          if (entry.desired !== sent) continue;
          const retryable = this.options.isRetryable?.(error) ?? true;
          entry.failure = { error, retryable };
          if (retryable) this.scheduleRetry(questionId, entry);
          return;
        }

        entry.persisted = sent;
        entry.autoRetries = 0;
        if (entry.desired === sent) entry.failure = null;
        this.options.onSaved?.(questionId, sent, result);
      }
    } finally {
      this.running.delete(questionId);
      this.publish();
    }
  }

  private scheduleRetry(questionId: string, entry: Entry<Meta>) {
    const delay = this.retryDelays[entry.autoRetries];
    if (delay === undefined || this.disposed) return;
    entry.autoRetries += 1;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.pump(questionId);
    }, delay);
  }

  private publish() {
    const saving = new Set<string>();
    const failed: Record<string, SaveFailure> = {};
    for (const [questionId, entry] of this.entries) {
      if (this.running.has(questionId)) saving.add(questionId);
      if (entry.failure) failed[questionId] = entry.failure;
    }
    this.snapshot = { saving, failed };
    for (const listener of this.listeners) listener();
  }
}
