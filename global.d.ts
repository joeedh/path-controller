/**
 * Global declarations for what path-controller defines: the members util/polyfill.ts adds to built-in
 * types, the symbols it keys metadata by, and the names it puts on `window` for debugging.
 */

/* eslint-disable no-var */

/** The flags of `window.DEBUG`. Each module that reads one adds it here by declaration merging. */
interface PathUXDebug {}

interface Window {
  DEBUG?: { [k: string]: boolean | undefined } & PathUXDebug;
  parseToolPath: (path: string) => unknown;

  /* The event debugger in util/polyfill.ts */
  _disable_all_listeners?: boolean;
  eventDebugModule: unknown;
  debugEventLists: unknown;
  debugEventList: unknown[];

  /* Debug and test helpers */
  destroyAllCSS: () => void;
  _testLoadFile: (exts?: string[]) => void;
  _testSaveFile: () => void;
}

/* `readonly` on keystr is load-bearing: an interface property only keeps its
   `unique symbol` type when it is readonly. Without it the symbol widens to
   plain `symbol` and every `[Symbol.keystr]()` member becomes a symbol *index
   signature* rather than a named property, so nothing satisfies a
   `{[Symbol.keystr](): ...}` constraint. */
interface SymbolConstructor {
  readonly keystr: unique symbol;
}

interface Array<T> {
  /** Remove element at index, shifting remaining elements left */
  pop_i(idx: number): void;
  /** Remove first occurrence of item from array */
  remove(item: T, suppressError?: boolean): void;
  replace(existing: T, replacement: T): void;

  /** Like TypedArray.set -- copy elements from source array */
  set(array: ArrayLike<T>, srcOffset?: number, destOrCount?: number, count?: number): this;
  /** Filter out elements matching predicate (inverse of filter) */
  reject(func: (item: T) => boolean): T[];
  /** Get keystr for use as map/set key */
  // causes very weird type corruption errors
  // [Symbol.keystr](): string;
}

interface Math {
  /** Fractional part of a number */
  fract(f: number): number;
  /** Tent function */
  tent(f: number): number;
}

/* `string | number` matches Keyable in util/util.ts, and the Number
   implementation really does return the number itself. */
interface String {
  contains(substr: string): boolean;
  [Symbol.keystr](): string | number;
}

interface Number {
  [Symbol.keystr](): string | number;
}

interface Boolean {
  [Symbol.keystr](): string | number;
}

/** globalThis extensions (from util/util.ts) */
declare var get_callstack: (msg?: string) => string;
declare var print_stack: (...args: unknown[]) => void;
declare var _debug_event_listeners: boolean | undefined;
