import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AnswerSync } from "./answer-sync";

/** A save function whose requests the test settles by hand, to control the order of events. */
function manualServer() {
  const calls: { questionId: string; optionId: string | null; resolve: () => void; reject: (e: unknown) => void }[] = [];
  const save = (questionId: string, optionId: string | null) =>
    new Promise<string>((resolve, reject) => {
      calls.push({ questionId, optionId, resolve: () => resolve("ok"), reject });
    });
  return { calls, save };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

class NetworkError extends Error {}
class LockedError extends Error {}
const isRetryable = (error: unknown) => !(error instanceof LockedError);

describe("AnswerSync: saving", () => {
  it("saves the selected answer and reports it as persisted", async () => {
    const saved: [string, string | null][] = [];
    const sync = new AnswerSync<undefined, string>({
      save: async () => "ok",
      onSaved: (q, o) => saved.push([q, o]),
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    assert.deepEqual(saved, [["q1", "a"]]);
    assert.equal(sync.persistedOf("q1"), "a");
    assert.deepEqual(sync.persistedAnswers(), { q1: "a" });
  });

  it("passes the metadata of the selection (time spent) to save", async () => {
    const metas: unknown[] = [];
    const sync = new AnswerSync<{ seconds: number }, string>({
      save: async (_q, _o, meta) => {
        metas.push(meta);
        return "ok";
      },
      retryDelaysMs: [],
    });
    await sync.select("q1", "a", { seconds: 7 });
    assert.deepEqual(metas, [{ seconds: 7 }]);
  });

  it("sends only the latest choice when the student changes their mind at once", async () => {
    const sent: (string | null)[] = [];
    const sync = new AnswerSync<undefined, string>({
      save: async (_q, o) => {
        sent.push(o);
        return "ok";
      },
      retryDelaysMs: [],
    });
    void sync.select("q1", "a");
    void sync.select("q1", "b");
    await sync.select("q1", "c");
    assert.deepEqual(sent, ["c"]);
    assert.equal(sync.persistedOf("q1"), "c");
  });

  it("never lets two requests for one question overlap, and ends with the latest choice", async () => {
    const server = manualServer();
    const sync = new AnswerSync<undefined, string>({ save: server.save, retryDelaysMs: [] });

    void sync.select("q1", "a");
    await tick();
    assert.equal(server.calls.length, 1); // "a" is in flight
    void sync.select("q1", "b"); // changed while "a" is in flight
    await tick();
    assert.equal(server.calls.length, 1); // "b" waits its turn

    server.calls[0]!.resolve();
    await tick();
    assert.deepEqual(server.calls.map((c) => c.optionId), ["a", "b"]);
    server.calls[1]!.resolve();
    const result = await sync.flush();
    assert.equal(result.ok, true);
    assert.equal(sync.persistedOf("q1"), "b");
  });

  it("saves a cleared answer (null)", async () => {
    const sent: (string | null)[] = [];
    const sync = new AnswerSync<undefined, string>({
      save: async (_q, o) => {
        sent.push(o);
        return "ok";
      },
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    await sync.select("q1", null);
    assert.deepEqual(sent, ["a", null]);
    assert.deepEqual(sync.persistedAnswers(), {});
  });

  it("does not send anything for a question already saved with the same choice", async () => {
    let calls = 0;
    const sync = new AnswerSync<undefined, string>({
      save: async () => (calls++, "ok"),
      initial: { q1: "a", q2: null },
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    assert.equal(calls, 0);
    assert.deepEqual((await sync.flush()), { ok: true, unsaved: [] });
  });

  it("flush does not hang after a select that needed no request", async () => {
    const sync = new AnswerSync<undefined, string>({ save: async () => "ok", initial: { q1: "a" }, retryDelaysMs: [] });
    await sync.select("q1", "a");
    const result = await Promise.race([
      sync.flush(),
      new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 500)),
    ]);
    assert.notEqual(result, "hung");
  });
});

describe("AnswerSync: failures and retries", () => {
  it("remembers a failed save instead of dropping it", async () => {
    const sync = new AnswerSync<undefined, string>({
      save: async () => {
        throw new NetworkError("offline");
      },
      isRetryable,
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    assert.equal(sync.getSnapshot().failed["q1"]?.retryable, true);
    assert.equal(sync.persistedOf("q1"), null);
    assert.equal(sync.desiredOf("q1"), "a"); // the screen keeps what the student chose
  });

  it("flush retries a failed save with the latest choice and succeeds", async () => {
    let offline = true;
    const sent: (string | null)[] = [];
    const sync = new AnswerSync<undefined, string>({
      save: async (_q, o) => {
        sent.push(o);
        if (offline) throw new NetworkError("offline");
        return "ok";
      },
      isRetryable,
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    await sync.select("q1", "b"); // still offline: fails again
    offline = false;

    const result = await sync.flush();

    assert.equal(result.ok, true);
    assert.equal(sync.persistedOf("q1"), "b");
    assert.equal(sent.at(-1), "b");
    assert.deepEqual(sync.getSnapshot().failed, {});
  });

  it("flush reports what is still unsaved when the server stays unreachable", async () => {
    const sync = new AnswerSync<undefined, string>({
      save: async () => {
        throw new NetworkError("offline");
      },
      isRetryable,
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    await sync.select("q2", "b");
    const result = await sync.flush();
    assert.equal(result.ok, false);
    assert.deepEqual(result.unsaved.sort(), ["q1", "q2"]);
  });

  it("does not retry an error that retrying cannot fix, but still reports it", async () => {
    let calls = 0;
    const sync = new AnswerSync<undefined, string>({
      save: async () => {
        calls++;
        throw new LockedError("locked");
      },
      isRetryable,
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    const result = await sync.flush();
    assert.equal(calls, 1);
    assert.equal(result.ok, false);
    assert.equal(sync.getSnapshot().failed["q1"]?.retryable, false);
  });

  it("sends the new choice, and records no failure, if the student changed it while a save failed", async () => {
    const server = manualServer();
    const sync = new AnswerSync<undefined, string>({ save: server.save, isRetryable, retryDelaysMs: [] });
    void sync.select("q1", "a");
    await tick();
    void sync.select("q1", "b");
    server.calls[0]!.reject(new NetworkError("offline")); // the request for "a" fails
    await tick();
    assert.equal(server.calls.length, 2);
    assert.equal(server.calls[1]!.optionId, "b");
    server.calls[1]!.resolve();
    const result = await sync.flush();
    assert.equal(result.ok, true);
    assert.equal(sync.persistedOf("q1"), "b");
  });

  it("retries a temporary failure by itself after a pause", async () => {
    let attempts = 0;
    const sync = new AnswerSync<undefined, string>({
      save: async () => {
        attempts++;
        if (attempts < 3) throw new NetworkError("flaky");
        return "ok";
      },
      isRetryable,
      retryDelaysMs: [5, 5, 5],
    });
    await sync.select("q1", "a");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(attempts, 3);
    assert.equal(sync.persistedOf("q1"), "a");
    sync.dispose();
  });

  it("stops the automatic retries after dispose", async () => {
    let attempts = 0;
    const sync = new AnswerSync<undefined, string>({
      save: async () => {
        attempts++;
        throw new NetworkError("offline");
      },
      isRetryable,
      retryDelaysMs: [20, 20],
    });
    await sync.select("q1", "a");
    sync.dispose();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(attempts, 1);
  });

  it("retryFailed retries only temporary failures", async () => {
    let offline = true;
    const sync = new AnswerSync<undefined, string>({
      save: async (q) => {
        if (q === "locked") throw new LockedError("locked");
        if (offline) throw new NetworkError("offline");
        return "ok";
      },
      isRetryable,
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    await sync.select("locked", "a");
    offline = false;
    await sync.retryFailed();
    assert.equal(sync.persistedOf("q1"), "a");
    assert.equal(sync.persistedOf("locked"), null);
  });
});

describe("AnswerSync: flushing before submit", () => {
  it("waits for a slow save that is still in flight", async () => {
    const server = manualServer();
    const sync = new AnswerSync<undefined, string>({ save: server.save, retryDelaysMs: [] });
    void sync.select("q1", "a");
    await tick();

    let done = false;
    const flushing = sync.flush().then((result) => {
      done = true;
      return result;
    });
    await tick();
    assert.equal(done, false); // submit must still be waiting

    server.calls[0]!.resolve();
    const result = await flushing;
    assert.equal(result.ok, true);
    assert.deepEqual(sync.persistedAnswers(), { q1: "a" });
  });

  it("waits for saves of several questions", async () => {
    const server = manualServer();
    const sync = new AnswerSync<undefined, string>({ save: server.save, retryDelaysMs: [] });
    void sync.select("q1", "a");
    void sync.select("q2", "b");
    void sync.select("q3", "c");
    await tick();
    const flushing = sync.flush();
    server.calls.forEach((call) => call.resolve());
    const result = await flushing;
    assert.equal(result.ok, true);
    assert.deepEqual(sync.persistedAnswers(), { q1: "a", q2: "b", q3: "c" });
  });

  it("flush with nothing to do returns immediately and ok (zero answers is a valid exam)", async () => {
    const sync = new AnswerSync<undefined, string>({ save: async () => "ok", initial: { q1: null, q2: null }, retryDelaysMs: [] });
    assert.deepEqual(await sync.flush(), { ok: true, unsaved: [] });
    assert.deepEqual(sync.persistedAnswers(), {});
  });

  it("markUnsynced makes the next flush send the answers again", async () => {
    const sent: [string, string | null][] = [];
    const sync = new AnswerSync<undefined, string>({
      save: async (q, o) => (sent.push([q, o]), "ok"),
      initial: { q1: "a", q2: null },
      retryDelaysMs: [],
    });
    sync.markUnsynced(["q1", "q2"]);
    assert.deepEqual(sync.persistedAnswers(), {}); // nothing is claimed as saved any more
    const result = await sync.flush();
    assert.equal(result.ok, true);
    assert.deepEqual(sent.sort(), [["q1", "a"], ["q2", null]]);
    assert.deepEqual(sync.persistedAnswers(), { q1: "a" });
  });

  it("adopt takes the server's state as the truth and forgets failures", async () => {
    const sync = new AnswerSync<undefined, string>({
      save: async () => {
        throw new NetworkError("offline");
      },
      isRetryable,
      retryDelaysMs: [],
    });
    await sync.select("q1", "a");
    assert.ok(sync.getSnapshot().failed["q1"]);
    sync.adopt({ q1: "z" });
    assert.equal(sync.desiredOf("q1"), "z");
    assert.equal(sync.persistedOf("q1"), "z");
    assert.deepEqual(sync.getSnapshot().failed, {});
    assert.equal((await sync.flush()).ok, true);
  });
});

describe("AnswerSync: observation", () => {
  it("notifies subscribers and reports saving questions", async () => {
    const server = manualServer();
    const sync = new AnswerSync<undefined, string>({ save: server.save, retryDelaysMs: [] });
    let notifications = 0;
    const stop = sync.subscribe(() => notifications++);

    void sync.select("q1", "a");
    await tick();
    assert.equal(sync.getSnapshot().saving.has("q1"), true);
    server.calls[0]!.resolve();
    await sync.flush();
    assert.equal(sync.getSnapshot().saving.has("q1"), false);
    assert.ok(notifications > 0);

    stop();
    const before = notifications;
    void sync.select("q1", "b");
    await tick();
    server.calls[1]!.resolve();
    await sync.flush();
    assert.equal(notifications, before); // unsubscribed: no more notifications
  });

  it("returns the same snapshot object until something changes", () => {
    const sync = new AnswerSync<undefined, string>({ save: async () => "ok", retryDelaysMs: [] });
    assert.equal(sync.getSnapshot(), sync.getSnapshot());
  });
});
