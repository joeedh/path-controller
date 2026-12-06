/**
 * A debug check of what a piece of code reads: it runs the code against a proxy of its root
 * object (a context) and records each property read through that proxy, by the path at which
 * the object read from was first reached.
 *
 * The data API cannot do this. It sees only the reads that go through `api.getValue` and
 * `resolvePath`, and a `canRun` reads the model directly. So this records object reads instead,
 * and a caller that wants datapaths or model terms runs each through the same recorder and
 * compares what the two read.
 *
 * Deliberately not re-exported by `toolsys/index.ts`, so none of it reaches the `pathux` barrel.
 */
import type { ContextLike } from "../controller/controller_abstract";
import type { IToolOpConstructor } from "./toolop";
import { toolopRefusal } from "./toolop";

/** What one run read. */
export interface ReadRecord<T> {
  readonly result: T;
  /**
   * Each read once, as a path from the root: `doc.layers.length`, `doc.layers[n].locked`, with
   * every element index written `[n]`. `path:kind` is an `instanceof` test of the object at
   * `path`. A read on the root itself is its key alone.
   */
  readonly reads: string[];
}

// built-ins whose methods throw when called on a proxy, since they read internal slots
const SLOTTED = [Map, Set, WeakMap, WeakSet, Date, RegExp, Promise, ArrayBuffer];

function slotted(obj: object): boolean {
  return ArrayBuffer.isView(obj) || SLOTTED.some((cls) => obj instanceof cls);
}

const INDEX = /^\d+$/;

/**
 * Records reads across several runs in one state of an app. An object keeps the path it was
 * first reached at for the recorder's whole life, so two runs that reach one object by
 * different routes name its reads alike.
 */
export class ReadRecorder {
  private readonly paths = new WeakMap<object, string>();
  private readonly proxies = new WeakMap<object, object>();
  private readonly targets = new WeakMap<object, object>();
  private reads: Set<string> | undefined;

  /** `ignore` drops the reads made on an object, though reads through it still record. */
  constructor(private readonly ignore: (obj: object) => boolean = () => false) {}

  /** Runs `fn` on a proxy of `root`, and records what it read until its result settles. */
  async run<R extends object, T>(root: R, fn: (root: R) => T): Promise<ReadRecord<Awaited<T>>> {
    if (this.reads) {
      throw new Error("ReadRecorder.run: a run is already recording");
    }
    const reads = new Set<string>();
    this.reads = reads;
    this.paths.set(root, this.paths.get(root) ?? "");
    try {
      const result = await fn(this.wrap(root) as R);
      return { result, reads: [...reads].sort() };
    } finally {
      this.reads = undefined;
    }
  }

  private name(target: object, key: string): string {
    const base = this.paths.get(target) ?? "?";
    if (INDEX.test(key)) {
      return `${base}[n]`;
    }
    return base === "" ? key : `${base}.${key}`;
  }

  private note(target: object, name: string): void {
    if (this.reads && !this.ignore(target)) {
      this.reads.add(name);
    }
  }

  private wrap(obj: object): object {
    const known = this.proxies.get(obj);
    if (known) {
      return known;
    }
    const proxy = new Proxy(obj, {
      get: (target, key, receiver) => {
        const value: unknown = Reflect.get(target, key, receiver);
        if (typeof key === "symbol") {
          return value;
        }
        if (typeof value === "function") {
          return slotted(target) ? value.bind(target) : value;
        }
        const name = this.name(target, key);
        this.note(target, name);
        if (value === null || typeof value !== "object") {
          return value;
        }
        // a frozen property must answer its own value, or the proxy throws
        const desc = Reflect.getOwnPropertyDescriptor(target, key);
        if (desc && !desc.configurable && !desc.writable) {
          return value;
        }
        const raw = this.targets.get(value) ?? value;
        if (!this.paths.has(raw)) {
          this.paths.set(raw, name);
        }
        return slotted(raw) ? raw : this.wrap(raw);
      },
      getPrototypeOf: (target) => {
        this.note(target, `${this.paths.get(target) ?? "?"}:kind`);
        return Reflect.getPrototypeOf(target);
      },
    });
    this.proxies.set(obj, proxy);
    this.targets.set(proxy, obj);
    return proxy;
  }
}

/** What a `canRun` answered and read. */
export interface CanRunReads {
  /** The refusal reason, or "" when the tool may run. */
  readonly answer: string;
  /** False when the answer through the proxy differed, so the reads are not to be trusted. */
  readonly sameAnswer: boolean;
  readonly reads: string[];
}

/**
 * Asks `cls.canRun` twice, once as it is and once through `recorder`, and returns what it read.
 * The answer through the proxy is compared with the real one, since a proxy can change an
 * identity test.
 */
export async function canRunReads(
  recorder: ReadRecorder,
  ctx: ContextLike,
  cls: IToolOpConstructor,
  toolop?: unknown
): Promise<CanRunReads> {
  const reasonOf = (refusal: { reason: string } | undefined) => refusal?.reason ?? "";
  const answer = reasonOf(await toolopRefusal(ctx, cls, toolop as never));
  const traced = await recorder.run(ctx, (proxied) => toolopRefusal(proxied, cls, toolop as never));
  return { answer, sameAnswer: reasonOf(traced.result) === answer, reads: traced.reads };
}
