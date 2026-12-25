/**
 * Debug hooks that let a recorder watch the tool system and the path watcher: an event when a
 * tool starts and when it ends, the `canRun` answers and toolstack locks still pending, the
 * notification work still queued, and whether all of it has settled.
 *
 * Off by default. With tracking off every hook in the tool system is one test of
 * {@link activityOn}, and nothing is recorded or allocated per tool.
 *
 * Deliberately not re-exported by `toolsys/index.ts`, so none of it reaches the `pathux` barrel:
 * import it from this module. See documentation/toolsystem.md § Watching the tool system.
 */
import type { ToolOpAny } from "../controller/controller_abstract";

/** The toolstack entry point a tool was run through. */
export type ToolCall = "exec" | "fold" | "execOrRedo" | "undo" | "redo" | "rerun";

/** What reached a tool, where the library knows it. */
export type ToolRouteKind = "hotkey" | "menu" | "button" | "widget" | "code";

/** How a tool ended. */
export type ToolEnding = "ran" | "refused" | "threw" | "cancelled";

/** Where a tool stands between its start and its end. */
export type ToolStage = "canRun" | "lock" | "running" | "modal";

export interface ToolRoute {
  readonly kind: ToolRouteKind;
  /** The key combination, the menu row's or button's toolpath, or the bound widget's datapath. */
  readonly detail?: string;
}

export interface ToolEvent {
  readonly phase: "start" | "end";
  /** Pairs a start with its end. */
  readonly id: number;
  /** The id of the macro a tool runs inside. */
  readonly parent?: number;
  readonly call: ToolCall;
  /**
   * The tool class's toolpath. An undo or redo learns its op only once it holds the lock, so
   * its start has none and its end names the op it undid or redid, if there was one.
   */
  readonly toolpath?: string;
  /**
   * The toolpath with its arguments as the caller wrote it: the string handed to
   * `api.execTool`, or the path a hotkey, menu row or button names. Otherwise the toolpath.
   */
  readonly command?: string;
  readonly modal: boolean;
  readonly route: ToolRoute;
  /** On an end only. */
  readonly ended?: ToolEnding;
  /** A refusal's reason, or the message of what was thrown. */
  readonly reason?: string;
}

/** A tool that has started and not ended. */
export interface OpenTool {
  /** The id of the event that started it. */
  readonly id: number;
  /** Where that event falls among all tool events, counted as {@link toolEventCount} counts. */
  readonly order: number;
  /** When it started, in `Date.now()` milliseconds. */
  readonly since: number;
  readonly start: ToolEvent;
  readonly stage: ToolStage;
  /**
   * A modal tool that has finished starting and holds the input, or a macro whose open child
   * does: it waits for the next input and runs nothing until one comes.
   */
  readonly awaitsInput: boolean;
}

/** Notification work the path watcher has queued. */
export interface PathWork {
  /** The coalesced flush is scheduled and has not run. */
  readonly flushScheduled: boolean;
  /** The datapaths of the watchers waiting for that flush. */
  readonly dirty: string[];
  /** The datapaths of the watchers whose `{ trailing: ms }` debounce timer is running. */
  readonly debounced: string[];
  /** Poll ticks since tracking was turned on. Polling is never pending; see the docs. */
  readonly pollTicks: number;
}

export interface SettleState {
  readonly settled: boolean;
  /** Tools started since tracking was turned on that have not ended. */
  readonly tools: OpenTool[];
  /** `canRun` answers still pending, from every caller of `toolopRefusal`. */
  readonly canRun: number;
  /** Toolstack operations holding or waiting for a toolstack's lock. */
  readonly locks: number;
  /** Modal event handlers that returned a promise which has not settled. */
  readonly handlers: number;
  readonly paths: PathWork;
  /**
   * Whether nothing is running: `settled`, except that a tool waiting for input may stay open,
   * provided no modal handler is still running.
   */
  readonly idle: boolean;
}

export type ToolListener = (event: ToolEvent) => void;

/** True while tracking is on. Every hook reads it before it does anything. */
export let activityOn = false;

// a counter taken while tracking was on is given back only in the same generation, so turning
// tracking off and on again never leaves a count below zero
let generation = 1;
let nextId = 1;
let events = 0;
let canRunPending = 0;
let locksHeld = 0;
let handlersPending = 0;
let pollTicks = 0;
let route: ToolRoute | undefined;
let routeCommand: string | undefined;
let pathProbe: (() => Omit<PathWork, "pollTicks">) | undefined;

const CODE: ToolRoute = { kind: "code" };
const listeners = new Set<ToolListener>();
const open = new Map<
  number,
  { start: ToolEvent; stage: ToolStage; order: number; since: number; input: boolean }
>();
let opIds = new WeakMap<object, number>();
let spellings = new WeakMap<object, string>();

/** Turns tracking on or off. Turning it off forgets every open tool and every count. */
export function setActivityTracking(on: boolean): void {
  if (on === activityOn) {
    return;
  }
  activityOn = on;
  generation++;
  open.clear();
  canRunPending = locksHeld = handlersPending = pollTicks = 0;
  route = undefined;
  opIds = new WeakMap();
  spellings = new WeakMap();
}

/** Hears every tool event, synchronously. Returns the function that stops it. */
export function onToolEvent(listener: ToolListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How many tool events have been sent since the module loaded; a test of the off path reads it. */
export function toolEventCount(): number {
  return events;
}

/** The tools that have started and not ended, oldest first. */
export function openTools(): OpenTool[] {
  return [...open.values()].map(({ start, stage, order, since }) => ({
    id: start.id,
    order,
    since,
    start,
    stage,
    awaitsInput: awaitsInput(start.id),
  }));
}

// a macro waits for input through its open modal child, which holds the input itself
function awaitsInput(id: number): boolean {
  const entry = open.get(id);
  if (entry === undefined || entry.stage !== "modal") {
    return false;
  }
  if (entry.input) {
    return true;
  }
  return [...open.values()].some(
    (child) => child.start.parent === id && awaitsInput(child.start.id)
  );
}

/** `canRun` answers still pending. */
export function pendingCanRun(): number {
  return canRunPending;
}

/** The notification work the path watcher has queued. */
export function pendingPathWork(): PathWork {
  const work = pathProbe?.() ?? { flushScheduled: false, dirty: [], debounced: [] };
  return { ...work, pollTicks };
}

/** Everything still pending, and whether that is nothing. Throws while tracking is off. */
export function settleState(): SettleState {
  if (!activityOn) {
    throw new Error("settleState: tool activity tracking is off; call setActivityTracking(true)");
  }
  const tools = openTools();
  const paths = pendingPathWork();
  const settled =
    tools.length === 0 &&
    canRunPending === 0 &&
    locksHeld === 0 &&
    !paths.flushScheduled &&
    paths.dirty.length === 0 &&
    paths.debounced.length === 0;
  const quiet =
    canRunPending === 0 &&
    locksHeld === 0 &&
    handlersPending === 0 &&
    !paths.flushScheduled &&
    paths.dirty.length === 0 &&
    paths.debounced.length === 0;
  const idle = quiet && tools.every((tool) => tool.awaitsInput);
  return {
    settled,
    tools,
    canRun  : canRunPending,
    locks   : locksHeld,
    handlers: handlersPending,
    paths,
    idle,
  };
}

/** Whether every tool has ended and no answer, lock, flush or debounce is pending. */
export function isSettled(): boolean {
  return settleState().settled;
}

/**
 * Resolves with the state once it has settled, read twice a macrotask apart so that work a
 * finished tool queues in a `then` is seen; or with the unsettled state after `timeout`
 * milliseconds. Holds nothing back: it only looks.
 */
export async function whenSettled(timeout = 5000): Promise<SettleState> {
  const deadline = Date.now() + timeout;
  let quiet = false;
  for (;;) {
    const state = settleState();
    if (state.settled && quiet) {
      return state;
    }
    quiet = state.settled;
    if (!state.settled && Date.now() >= deadline) {
      return state;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Names what reaches the tools started until {@link clearToolRoute}. A route wraps a
 * synchronous call, which is where `execTool` reads it. Does nothing while tracking is off.
 */
export function setToolRoute(kind: ToolRouteKind, detail?: string, command?: string): void {
  if (activityOn) {
    route = { kind, detail };
    routeCommand = command;
  }
}

/** Clears the route {@link setToolRoute} set. */
export function clearToolRoute(): void {
  route = undefined;
  routeCommand = undefined;
}

/** Records the string a caller named `op` by, as `api.execTool` received it. */
export function noteToolSpelling(op: object, written: string): void {
  spellings.set(op, written);
}

function toolpathOf(op: ToolOpAny): string | undefined {
  const cls = op.constructor as unknown as { tooldef(): { toolpath?: string } };
  return cls.tooldef().toolpath;
}

function send(event: ToolEvent): void {
  events++;
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      console.error("a tool event listener threw", error);
    }
  }
}

/**
 * Starts a tool and returns its id. Called only while tracking is on. `headless` says that the
 * op will not start the gesture it has.
 */
export function toolBegin(
  call: ToolCall,
  op?: ToolOpAny,
  parent?: ToolOpAny,
  stage: ToolStage = "canRun",
  headless = false
): number {
  const id = nextId++;
  const toolpath = op ? toolpathOf(op) : undefined;
  const parentId = parent ? opIds.get(parent) : undefined;
  // a tool inside a macro carries the route that started the macro, not whatever is set now
  const outer = parentId !== undefined ? open.get(parentId) : undefined;
  const command = outer ? toolpath : (routeCommand ?? toolpath);
  const start: ToolEvent = {
    phase: "start",
    id,
    ...(parentId !== undefined && { parent: parentId }),
    call,
    toolpath,
    command: op ? (spellings.get(op) ?? command) : undefined,
    modal  : !!op && !headless && (!!op.is_modal || op.handlerClass() !== undefined),
    route  : outer ? outer.start.route : (route ?? CODE),
  };
  if (op) {
    opIds.set(op, id);
  }
  open.set(id, { start, stage, order: events + 1, since: Date.now(), input: false });
  send(start);
  return id;
}

/** Moves an open tool to `stage`, naming its op if the start could not. */
export function toolStage(id: number, stage: ToolStage, op?: ToolOpAny): void {
  const entry = open.get(id);
  if (entry) {
    entry.stage = stage;
    if (op && entry.start.toolpath === undefined) {
      opIds.set(op, id);
      entry.start = { ...entry.start, toolpath: toolpathOf(op), modal: !!op.is_modal };
    }
  }
}

/**
 * Marks the open tool `op` as holding the input, from its `modalStart` taking the event capture
 * to its `modalEnd`. Called only while tracking is on.
 */
export function toolHoldsInput(op: object, holds: boolean): void {
  const id = opIds.get(op);
  const entry = id === undefined ? undefined : open.get(id);
  if (entry) {
    entry.input = holds;
  }
}

/** The id the open tool `op` was started under, or 0. */
export function toolIdOf(op: object): number {
  const id = opIds.get(op);
  return id !== undefined && open.has(id) ? id : 0;
}

/** Ends an open tool. A second end of the same id does nothing. */
export function toolEnd(id: number, ended: ToolEnding, reason?: string): void {
  const entry = open.get(id);
  if (!entry) {
    return;
  }
  open.delete(id);
  send({ ...entry.start, phase: "end", ended, ...(reason !== undefined && { reason }) });
}

/** Ends an open tool with what was thrown: a refusal or an error. */
export function toolThrew(id: number, error: unknown): void {
  // matched by name, as ToolRefusedError.is does, so this module imports nothing at runtime
  if (error instanceof Error && error.name === "ToolRefusedError") {
    toolEnd(id, "refused", (error as Error & { reason?: string }).reason ?? error.message);
  } else {
    toolEnd(id, "threw", error instanceof Error ? error.message : String(error));
  }
}

/** Ends a tool whose call has returned, unless it is a modal tool still running. */
export function toolReturned(id: number): void {
  if (open.get(id)?.stage !== "modal") {
    toolEnd(id, "ran");
  }
}

/** Follows `run` to the end of the tool `id`. Called only while tracking is on. */
export function trackRun<T>(id: number, run: Promise<T>): Promise<T> {
  return run.then(
    (value) => {
      toolReturned(id);
      return value;
    },
    (error: unknown) => {
      toolThrew(id, error);
      throw error;
    }
  );
}

/** Counts `answer` as a pending `canRun` answer until it settles. */
export function countCanRun<T>(answer: Promise<T>): Promise<T> {
  const gen = generation;
  canRunPending++;
  return answer.finally(() => {
    if (gen === generation) {
      canRunPending--;
    }
  });
}

/** Counts what a modal event handler returned, if it is a promise, until it settles. */
export function countHandler(result: unknown): void {
  if (typeof (result as PromiseLike<unknown> | undefined)?.then !== "function") {
    return;
  }
  const gen = generation;
  handlersPending++;
  const done = () => {
    if (gen === generation) {
      handlersPending--;
    }
  };
  // a rejection is passed on unhandled, as it would be with tracking off
  (result as PromiseLike<unknown>).then(done, (error: unknown) => {
    done();
    throw error;
  });
}

/** Counts a toolstack operation that holds or waits for the lock; returns its token. */
export function lockBegin(): number {
  locksHeld++;
  return generation;
}

export function lockEnd(token: number): void {
  if (token === generation) {
    locksHeld--;
  }
}

/** Counts one poll tick. */
export function notePollTick(): void {
  pollTicks++;
}

/** Hears a change notification: a datapath, a property name, or neither for a global one. */
export type NotifyListener = (path: string | undefined, prop: string | undefined) => void;

const notifyListeners = new Set<NotifyListener>();

/** Hears every change notification the path watcher is given, synchronously. Returns the stop. */
export function onPathNotify(listener: NotifyListener): () => void {
  notifyListeners.add(listener);
  return () => notifyListeners.delete(listener);
}

/** Passes one change notification to the listeners. Called only while tracking is on. */
export function notePathNotify(path: string | undefined, prop: string | undefined): void {
  for (const listener of notifyListeners) {
    try {
      listener(path, prop);
    } catch (error) {
      console.error("a path notification listener threw", error);
    }
  }
}

/** The path watcher's report of its queued work, installed once by pathwatch.ts. */
export function setPathWorkProbe(probe: () => Omit<PathWork, "pollTicks">): void {
  pathProbe = probe;
}
