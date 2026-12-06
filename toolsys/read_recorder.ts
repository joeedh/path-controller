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
   * Each read once, in the order first made, as a path from the root: `doc.layers.length`, `doc.layers[n].locked`, with
   * every element index written `[n]`. `path:kind` is an `instanceof` test of the object at
   * `path`. A read on the root itself is its key alone.
   */
  readonly reads: string[];
  /**
   * For each getter read, the reads made while it ran, the reads of getters it read included.
   * A getter read twice lists what both runs read.
   */
  readonly getters: Record<string, string[]>;
}

// built-ins whose methods throw when called on a proxy, since they read internal slots
const SLOTTED = [Map, Set, WeakMap, WeakSet, Date, RegExp, Promise, ArrayBuffer];

function slotted(obj: object): boolean {
  return ArrayBuffer.isView(obj) || SLOTTED.some((cls) => obj instanceof cls);
}

const INDEX = /^\d+$/;

/** Whether `key` is an accessor property of `obj` or of its prototype chain. */
function isGetter(obj: object, key: string): boolean {
  for (let level: object | null = obj; level; level = Object.getPrototypeOf(level)) {
    const desc = Object.getOwnPropertyDescriptor(level, key);
    if (desc) {
      return desc.get !== undefined;
    }
  }
  return false;
}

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
  private getters = new Map<string, Set<string>>();
  // one per getter running, innermost last; each read is added to all of them
  private frames: Set<string>[] = [];

  /** `ignore` drops the reads made on an object, though reads through it still record. */
  constructor(private readonly ignore: (obj: object) => boolean = () => false) {}

  /** Runs `fn` on a proxy of `root`, and records what it read until its result settles. */
  async run<R extends object, T>(root: R, fn: (root: R) => T): Promise<ReadRecord<Awaited<T>>> {
    if (this.reads) {
      throw new Error("ReadRecorder.run: a run is already recording");
    }
    const reads = new Set<string>();
    this.reads = reads;
    this.getters = new Map();
    this.frames = [];
    this.paths.set(root, this.paths.get(root) ?? "");
    try {
      // awaited only when it is a promise, since an await reads `then` off the result
      const out = fn(this.wrap(root) as R);
      const result = (out instanceof Promise ? await out : out) as Awaited<T>;
      const getters = Object.fromEntries([...this.getters].map(([name, set]) => [name, [...set]]));
      return { result, reads: [...reads], getters };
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

  /** Adds a read to every getter that is running. */
  private noteInside(target: object, name: string): void {
    if (this.reads && !this.ignore(target)) {
      for (const frame of this.frames) {
        frame.add(name);
      }
    }
  }

  /** Records a read, returning whether it is the first of its name in this run. */
  private note(target: object, name: string): boolean {
    if (!this.reads || this.ignore(target) || this.reads.has(name)) {
      return false;
    }
    this.reads.add(name);
    return true;
  }

  private wrap(obj: object): object {
    const known = this.proxies.get(obj);
    if (known) {
      return known;
    }
    const proxy = new Proxy(obj, {
      get: (target, key, receiver) => {
        // `then` is read by an await or a promise's resolution, not by the code itself
        if (typeof key === "symbol" || key === "then") {
          return Reflect.get(target, key, receiver);
        }
        // noted before a getter runs, so the reads it makes come after it and the last read of
        // a run is the one that fetched a value
        const name = this.name(target, key);
        const fresh = this.note(target, name);
        const inner = this.reads && isGetter(target, key) ? new Set<string>() : undefined;
        let value: unknown;
        if (inner) {
          this.frames.push(inner);
          try {
            value = Reflect.get(target, key, receiver);
          } finally {
            this.frames.pop();
          }
        } else {
          value = Reflect.get(target, key, receiver);
        }
        if (typeof value === "function") {
          // a method is not a read of data; the reads its call makes are
          if (fresh) {
            this.reads?.delete(name);
          }
          return slotted(target) ? value.bind(target) : value;
        }
        this.noteInside(target, name);
        if (inner) {
          const known = this.getters.get(name);
          this.getters.set(name, known ? new Set([...known, ...inner]) : inner);
        }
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
        const name = `${this.paths.get(target) ?? "?"}:kind`;
        this.note(target, name);
        this.noteInside(target, name);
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
  /** The reads made inside each getter it read, as {@link ReadRecord.getters}. */
  readonly getters: Record<string, string[]>;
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
  return {
    answer,
    sameAnswer: reasonOf(traced.result) === answer,
    reads     : traced.reads,
    getters   : traced.getters,
  };
}
