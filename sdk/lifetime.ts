/** Track work owned by this client so its SQLite connection is only closed while idle. */
import type { Iris, Terminal, Thread } from "../src/runtime/iris.ts";
import type { Agent, Run } from "../src/runtime/types.ts";

export function clientLifetime(iris: Iris) {
  const shutdown = new AbortController();
  let active = 0;
  const channels = new Set<Terminal>();

  function check(): void {
    if (shutdown.signal.aborted) throw new Error("This Iris client is closed.");
  }

  async function follow<T>(work: () => Promise<T>): Promise<T> {
    check();
    active++;
    try {
      return await work();
    } finally {
      active--;
    }
  }

  function terminal(agent: Agent, thread: Thread): Terminal {
    check();
    let released = false;
    let following = 0;
    let observerError: { error: unknown } | undefined;
    // An application callback can throw while an embedded model is still using this home.
    // Report that error after the channel has finished following the run.
    function deliver<T>(listener: ((value: T) => void) | undefined, value: T): void {
      if (released || observerError || !listener) return;
      try {
        listener(value);
      } catch (error) {
        observerError = { error };
      }
    }
    function checked<T>(result: T): T {
      if (observerError) {
        const { error } = observerError;
        observerError = undefined;
        throw error;
      }
      return result;
    }
    const channel = iris.terminal(agent, {
      ...thread,
      show: event => deliver(thread.show, event),
      onSuggestion: thread.onSuggestion && (text => deliver(thread.onSuggestion, text)),
    });
    function usable(): void {
      check();
      if (released) throw new Error("This Iris conversation handle is closed.");
      if (iris.agent(agent.id)?.id !== agent.id) throw new Error("This agent was deleted.");
    }
    function use(work: () => Promise<Run[]>): Promise<Run[]>;
    function use(work: () => Promise<Run[]> | null): Promise<Run[]> | null;
    function use(work: () => Promise<Run[]> | null): Promise<Run[]> | null {
      try {
        usable();
      } catch (error) {
        return Promise.reject(error);
      }
      active++;
      following++;
      function release(): void {
        active--;
        following--;
        if (released && !following) channel.close();
      }
      try {
        const result = work();
        if (result) return result.then(checked).finally(release);
        release();
        return null;
      } catch (error) {
        release();
        return Promise.reject(error);
      }
    }
    const handle: Terminal = {
      open: () => use(channel.open),
      post(text, options) { usable(); return channel.post(text, options); },
      send: (text, approves, options) => use(() => channel.send(text, approves, options)),
      answer: (id, text, decision) => use(() => channel.answer(id, text, decision)),
      choose: (id, tapped) => use(() => channel.choose(id, tapped)),
      chat: lines => use(() => channel.chat(lines)),
      sendSuggestion: text => use(() => channel.sendSuggestion(text)),
      watch() { usable(); return checked(channel.watch()); },
      flush() { usable(); checked(channel.flush()); },
      stop() { usable(); return channel.stop(); },
      close() {
        released = true;
        channels.delete(handle);
        if (!following) channel.close();
      },
    };
    channels.add(handle);
    return handle;
  }

  function close(): void {
    if (shutdown.signal.aborted) return;
    if (active) throw new Error("Iris is busy. Wait for pending operations before closing the client.");
    for (const channel of channels) channel.close();
    iris.close();
    shutdown.abort();
  }
  return { check, follow, terminal, close, signal: shutdown.signal };
}
