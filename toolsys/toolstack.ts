"use strict";
import nstructjs from "../util/struct";
import * as util from "../util/util";
import { StructReader } from "../util/nstructjs";
import {
  isFoldableToolOp,
  runToolPhases,
  ToolRefusedError,
  toolopRefusal,
  UndoFlags,
} from "./toolop";
import type { RunnableToolPhase, ToolExecPhase } from "./toolop";
import { IToolOpConstructor, ToolOp } from "./toolop";
import type { Refusal } from "./toolop";
import { ContextLike, ToolOpAny } from "../controller/controller_abstract";
import { noteFollowedInputMoved } from "../controller/notify_gen";
import type { ModalState } from "../util/simple_events";
import {
  cancelGesture,
  Gesture,
  handlerFor,
  type GestureStack,
  type ToolStartOptions,
} from "./gesture";
import type { AnyToolHandler } from "./toolhandler";
import { ToolMacro } from "./toolmacro";
import {
  keepModalPointers,
  releasePointers,
  watchPointers,
  type HandedPointer,
} from "../util/extra_pointers";
import {
  activityOn,
  lockBegin,
  lockEnd,
  toolBegin,
  toolIdOf,
  toolEnd,
  toolStage,
  toolThrew,
  trackRun,
  type ToolCall,
} from "./activity";

const asyncCheck = async (p: unknown) => (p instanceof Promise ? await p : undefined);

/* ------------------------------------------------------------------ */
/*  ToolStack                                                         */
/* ------------------------------------------------------------------ */

// we can't ContextLike due to cyclic dependency
// created with the TS default in ContextLike itself

// kept off the stack itself, which is an array that saves and loads
const historyListeners = new WeakMap<object, Set<(action: "undo" | "redo") => void>>();

export class ToolStack<
  ContextCls extends ContextLike = ContextLike,
  ModalContextCls extends ContextCls = ContextCls,
  Op extends ToolOp<any, any, ContextCls, ModalContextCls> = ToolOp<
    any,
    any,
    ContextCls,
    ModalContextCls
  >,
> extends Array<Op> {
  commandQueue: any[] = [];
  static STRUCT: string;

  memLimit!: number;
  enforceMemLimit!: boolean;
  cur!: number;
  ctx: ContextCls;
  modalRunning!: number;
  modal_running!: boolean;
  toolctx?: ContextCls;
  _undo_branch: ToolOp[] | undefined;
  _stack?: this[0][];

  /**
   * Milliseconds a queued toolstack operation may wait before it is reported
   * as a probable deadlock. Zero disables the watchdog.
   */
  static lockWarnTimeoutMS = 5000;

  /** Called instead of the default console report when the watchdog fires. */
  onPossibleDeadlock?: (waiter: string, holder: string | undefined, ms: number) => void;

  /** Resolves when the operation currently holding the lock releases it. */
  private _lockTail: Promise<unknown> = Promise.resolve();
  /** Label of the operation holding the lock, for deadlock reports. */
  private _lockLabel?: string;
  /** Operations waiting on the lock, not counting the holder. */
  private _lockQueue = 0;
  private _revision = 0;
  /** The gestures running, innermost last. */
  private _gestures: Gesture[] = [];

  /** The handler of the innermost gesture running, if any. */
  get activeHandler(): AnyToolHandler | undefined {
    return this._gestures.at(-1)?.handler;
  }

  /** The running handler of the gesture that `op` is in, if any. */
  gestureOf(op: ToolOpAny): AnyToolHandler | undefined {
    return this._gestures.find((gesture) => gesture.op === op)?.handler;
  }

  /** Called before a gesture's handler starts. For an app's toolstack to override. */
  onGestureStart(_op: ToolOpAny, _handler: AnyToolHandler): void {}

  /**
   * Called once for each `onGestureStart`, after the gesture's last step, which for a cancelled
   * one is the undo. A gesture that threw or declined to start counts as cancelled, but not a
   * macro that keeps the members that ran.
   */
  onGestureEnd(_op: ToolOpAny, _handler: AnyToolHandler, _cancelled: boolean): void {}

  /**
   * Moves whenever the stack may have changed: a push, a fold, an undo, a redo, a cancel, a reset
   * or a load, and the start and end of a modal tool. A control that shows whether a command may
   * run compares it with the value it last saw, instead of asking every frame. A `push()` or a
   * `length = 0` made from outside the lock does not move it; call `touch()` after one.
   */
  get revision(): number {
    return this._revision;
  }

  /** Marks the stack as changed, for whatever reads `revision`. */
  touch(): void {
    this._revision++;
    noteFollowedInputMoved();
  }

  constructor(ctx?: ContextCls) {
    // note: nstructjs requires constructors take no required arguments
    super();

    this.memLimit = 512 * 1024 * 1024;
    this.enforceMemLimit = false;

    // ctx will be properly added later
    // TODO: remove ctx parameter from constructor
    this.cur = -1;
    this.ctx = ctx!;

    this.modalRunning = 0;
    this.modal_running = false;

    this._undo_branch = undefined; //used to save undo branch in case of tool cancel
  }

  prepend(tool: this[number]) {
    this.splice(0, 0, tool);
  }

  get head(): Promise<ToolOpAny | undefined> {
    return this.protect("toolstackHead", async () => this[this.cur], false);
  }

  /**
   * The op on top of the stack, read without queueing behind whatever holds the lock.
   * `ctx.last_tool` binds through this, since a datapath resolver cannot await.
   */
  get headOp(): ToolOpAny | undefined {
    return this[this.cur];
  }

  limitMemory(maxmem: number = this.memLimit, ctx: ContextCls = this.ctx): number {
    if (maxmem === undefined) {
      throw new Error("maxmem cannot be undefined");
    }

    let size = this.calcMemSize();

    let start = 0;

    while (start < this.cur - 2 && size > maxmem) {
      size -= this[start].calcMemSize(ctx);
      start++;
    }

    if (start === 0) {
      return size;
    }

    for (let i = 0; i < start; i++) {
      this[i].onUndoDestroy();
    }

    this.cur -= start;

    for (let i = 0; i < this.length - start; i++) {
      this[i] = this[i + start];
    }
    this.length -= start;

    return this.calcMemSize(ctx);
  }

  calcMemSize(ctx: ContextCls = this.ctx): number {
    let tot = 0;

    for (const tool of this) {
      try {
        tot += tool.calcMemSize(ctx);
      } catch (error) {
        util.print_stack(error as Error);
        console.error("Failed to execute a calcMemSize method");
      }
    }

    return tot;
  }

  setRestrictedToolContext(ctx: ContextCls): void {
    this.toolctx = ctx;
  }

  reset(ctx?: ContextCls): void {
    if (ctx !== undefined) {
      this.ctx = ctx;
    }

    this.modalRunning = 0;
    this.modal_running = false;
    // forgotten rather than ended
    this._gestures.length = 0;
    this.cur = -1;
    this.length = 0;
    this.touch();
  }

  /** True while an operation holds the lock. */
  get locked(): boolean {
    return this._lockLabel !== undefined;
  }

  /** Operations waiting on the lock, not counting the one holding it. */
  get lockQueueLength(): number {
    return this._lockQueue;
  }

  /**
   * Resolves once every operation queued so far has finished.
   *
   * Tools dispatched and not awaited — a gesture committing on release, a
   * delegate running an op — land here.
   */
  async idle(): Promise<void> {
    while (this.locked || this._lockQueue > 0) {
      await this._lockTail;
    }
  }

  /**
   * Runs cb with exclusive use of the toolstack, queued behind whatever is
   * already running so no two operations interleave their awaits.
   *
   * Never call this from inside another protected region — the lock is not
   * reentrant, and the inner call would wait forever on its own caller. Every
   * internal caller uses the unlocked `_`-prefixed implementation instead.
   * Pass `changes = false` for a read, so that it does not move `revision`.
   */
  private async protect<T>(label: string, cb: () => Promise<T>, changes = true): Promise<T> {
    const prev = this._lockTail;

    let release!: () => void;
    // published before the first await, or two callers claim the same slot
    this._lockTail = new Promise<void>((resolve) => (release = resolve));

    this._lockQueue++;
    const watchdog = this._startDeadlockWatchdog(label);
    const lockToken = activityOn ? lockBegin() : 0;

    try {
      await prev;
    } finally {
      this._lockQueue--;
      watchdog();
    }

    this._lockLabel = label;
    try {
      return await cb();
    } finally {
      // every change to the stack but a reset, a load and a modal tool's end runs under the lock;
      // a read such as head changes nothing, and touching for it would wake canRun buttons
      if (changes) {
        this.touch();
      }
      this._lockLabel = undefined;
      release();
      if (lockToken) {
        lockEnd(lockToken);
      }
    }
  }

  /** Takes the lock at once if nothing holds it or waits for it. Returns what releases it. */
  private _claim(label: string): (() => void) | undefined {
    // a waiter owns the next turn before it sets the label
    if (this.locked || this._lockQueue > 0) {
      return undefined;
    }
    let release!: () => void;
    this._lockTail = new Promise<void>((resolve) => (release = resolve));
    this._lockLabel = label;
    const lockToken = activityOn ? lockBegin() : 0;
    return () => {
      this._lockLabel = undefined;
      release();
      if (lockToken) {
        lockEnd(lockToken);
      }
    };
  }

  /** What a gesture may do to the stack. */
  private _gestureStack(): GestureStack {
    return {
      claim  : (label) => this._claim(label),
      protect: (label, cb, changes) => this.protect(label, cb, changes),
      isHead : (op) => this[this.cur] === op,
      isOpen : (op) => this.gestureOf(op) !== undefined,
      drop   : (branch) => this._dropHead(branch),
      report: (op, ctx, error, phase) => this._reportExecError(op, ctx as ContextCls, error, phase),
      touch  : () => this.touch(),
      opened: (gesture) => {
        this._gestures.push(gesture);
        this.modal_running = true;
        this.onGestureStart(gesture.op, gesture.handler);
      },
      closed: ({ op, handler }) => {
        const at = this._gestures.findIndex((gesture) => gesture.handler === handler);
        if (at >= 0) {
          this._gestures.splice(at, 1);
          this.modal_running = this._gestures.length > 0;
        }
        try {
          this.onGestureEnd(op, handler, handler.cancelled);
        } catch (error) {
          console.error("onGestureEnd threw", error);
        }
      },
    };
  }

  /** Arms the deadlock report, returning the function that disarms it. */
  private _startDeadlockWatchdog(label: string): () => void {
    const timeout = ToolStack.lockWarnTimeoutMS;
    if (!timeout) {
      return () => {};
    }

    const start = util.time_ms();
    const timer = setTimeout(() => {
      const ms = util.time_ms() - start;
      if (this.onPossibleDeadlock) {
        this.onPossibleDeadlock(label, this._lockLabel, ms);
      } else {
        console.error(
          `ToolStack: possible deadlock, "${label}" has waited ${ms | 0}ms ` +
            `for "${this._lockLabel ?? "(nothing)"}" to release the toolstack`
        );
      }
    }, timeout);

    return () => clearTimeout(timer);
  }

  /**
   * runs .undo,.redo if toolstack head is same as tool
   *
   * otherwise, .execTool(ctx, tool) is called.
   *
   * @param compareInputs : check if toolstack head has identical input values, defaults to false
   * */
  async execOrRedo(
    ctx: ContextCls,
    tool: ToolOp<any, any, ContextCls, ModalContextCls>,
    compareInputs: boolean = false
  ): Promise<boolean> {
    if (activityOn) {
      return this._tracked("execOrRedo", "execOrRedo", ctx, tool, () =>
        this._execOrRedo(ctx, tool, compareInputs)
      );
    }

    const check = this._checkCanRun(ctx, tool);
    if (check) {
      await check;
    }

    return this.protect("execOrRedo", () => this._execOrRedo(ctx, tool, compareInputs));
  }

  /**
   * What `execTool`, `foldOrExec` and `execOrRedo` do while tool activity tracking is on: ask
   * `canRun`, then run `cb` under the lock, reporting the tool's start and end. A modal tool's
   * end waits for its `modalEnd`. With tracking off those methods never reach here.
   */
  private _tracked<T>(
    call: ToolCall,
    label: string,
    ctx: ContextCls,
    toolop: ToolOpAny,
    cb: () => Promise<T>,
    headless = false
  ): Promise<T> {
    const id = toolBegin(call, toolop, undefined, "canRun", headless);
    return trackRun(
      id,
      (async () => {
        const check = this._checkCanRun(ctx, toolop);
        if (check) {
          await check;
        }
        toolStage(id, "lock");
        return this.protect(label, () => {
          toolStage(id, "running");
          return cb();
        });
      })()
    );
  }

  /** Runs `cb` under the lock as an undo, a redo or a rerun, reported. Only while tracking is on. */
  private _trackedHistory<T>(
    call: ToolCall,
    target: () => ToolOpAny | undefined,
    cb: () => Promise<T>
  ): Promise<T> {
    const id = toolBegin(call, undefined, undefined, "lock");
    return trackRun(
      id,
      this.protect(call, () => {
        toolStage(id, "running", target());
        return cb();
      })
    );
  }

  /**
   * Throws `ToolRefusedError` when `toolop` refuses. Runs outside `protect`, because `canRun` is
   * consumer code and the lock is not reentrant; the answer is therefore a gate rather than a
   * guarantee, and an op that must be certain still checks in `exec`.
   *
   * Answers synchronously whenever `canRun` does — the default — so an ordinary exec still claims
   * the lock in the turn it was issued, and cannot be overtaken by an undo issued right after it.
   * A tool whose `canRun` is async gives that ordering up.
   */
  private _checkCanRun(ctx: ContextCls, toolop: ToolOpAny): void | Promise<void> {
    const cls = toolop.constructor as unknown as IToolOpConstructor;
    const refuse = (refusal: Refusal | undefined) => {
      if (refusal) {
        throw new ToolRefusedError(refusal.reason, toolop, cls.tooldef().toolpath);
      }
    };

    const answer = toolopRefusal(ctx, cls, toolop as never);
    return answer instanceof Promise ? answer.then(refuse) : refuse(answer);
  }

  private async _execOrRedo(
    ctx: ContextCls,
    tool: ToolOp<any, any, ContextCls, ModalContextCls>,
    compareInputs: boolean
  ): Promise<boolean> {
    const head = this[this.cur]!;

    const ok = compareInputs
      ? ToolOp.Equals<ContextCls, ModalContextCls>(head, tool)
      : !!head && head.constructor === tool.constructor;

    tool.__memsize = undefined; //reset cache memsize

    if (ok) {
      //console.warn("Same tool detected");

      if (compareInputs) {
        // inputs match, so the head can just run again; _rerun undoes it first
        await this._rerun(head);
      } else {
        //inputs may differ, so drop the head and execute the new instance
        this._preflight(ctx, tool, "exec");
        await this._undo();
        await this._execTool(ctx, tool);
      }

      return false;
    } else {
      await this._execTool(ctx, tool);
      return true;
    }
  }

  private _preflight(
    ctx: ContextCls,
    tool: ToolOpAny,
    action: "exec" | "fold" | "undo" | "redo" | "rerun"
  ): void {
    const refusal = tool.historyPreflight(ctx, action);
    if (refusal)
      throw new ToolRefusedError(
        refusal.reason,
        tool,
        (tool.constructor as unknown as IToolOpConstructor).tooldef().toolpath
      );
  }

  private getUndoFlag(toolop: ToolOpAny) {
    let undoflag = (toolop.constructor as unknown as IToolOpConstructor).tooldef().undoflag;
    if (toolop.undoflag !== undefined) {
      undoflag = toolop.undoflag;
    }
    undoflag = undoflag === undefined ? 0 : undoflag;
    return undoflag;
  }

  /**
   * Runs `toolop`, or folds it into the head when the two are the same foldable
   * class and their keys match. Returns true when a new entry was pushed.
   *
   * The test and the write share one protected region, so nothing can move the
   * head between them — which is why a gesture coalesces here rather than by
   * reading `head` and driving `undo`/`redo` itself.
   */
  async foldOrExec(ctx: ContextCls, toolop: ToolOpAny): Promise<boolean> {
    const fold = async () => {
      const head = this[this.cur] as ToolOpAny | undefined;

      // Folding into an entry with a redo branch after it would leave the branch
      // standing over a value it was never built against
      const atHead = this.cur === this.length - 1;

      if (
        atHead &&
        head?.constructor === toolop.constructor &&
        isFoldableToolOp(head) &&
        isFoldableToolOp(toolop) &&
        head.foldKey() === toolop.foldKey()
      ) {
        this._preflight(ctx, toolop, "fold");
        await asyncCheck(head.foldFrom(toolop as typeof head, ctx));
        return false;
      }

      await this._execTool(ctx, toolop);
      return true;
    };
    if (activityOn) {
      return this._tracked("fold", "foldOrExec", ctx, toolop, fold);
    }

    // Both branches gate: a gesture whose op starts refusing mid-drag should stop, not fold
    const check = this._checkCanRun(ctx, toolop);
    if (check) {
      await check;
    }

    return this.protect("foldOrExec", fold);
  }

  /**
   * Runs `toolop`, or starts its gesture if it has a handler class. Resolves once the op has run,
   * or once the gesture has started. A gesture that declined to start resolves too.
   */
  async execTool(
    ctx: ContextCls,
    toolop: ToolOpAny,
    event?: PointerEvent,
    options?: ToolStartOptions
  ): Promise<void> {
    if (activityOn) {
      return this._tracked(
        "exec",
        "execTool",
        ctx,
        toolop,
        () => this._execTool(ctx, toolop, event, options),
        options?.modal === false
      );
    }

    const check = this._checkCanRun(ctx, toolop);
    if (check) {
      await check;
    }

    return this.protect("execTool", () => this._execTool(ctx, toolop, event, options));
  }

  /** Runs synchronous history preflight under the lock before recording or executing the op. */
  private async _execTool(
    ctx: ContextCls | ModalContextCls,
    toolop: this[0] | ToolOpAny,
    event?: PointerEvent,
    options?: ToolStartOptions
  ): Promise<void> {
    // Mutates the stack without taking the lock, so every caller must already hold it
    if (!this.locked) {
      throw new Error("_execTool ran outside a protected region");
    }

    this._preflight(ctx as ContextCls, toolop, "exec");
    const handler = handlerFor(toolop, options);
    if (toolop instanceof ToolMacro) {
      toolop._ran = undefined; // counted when it last ran
    }
    if (this.enforceMemLimit) {
      this.limitMemory(this.memLimit, ctx as ContextCls);
    }
    const undoflag = this.getUndoFlag(toolop);
    const pushed = !(undoflag & UndoFlags.NO_UNDO);

    if (pushed) {
      // Saved for a cancel or a throw, and taken before cur moves: the slot cur
      // lands on is the first redo entry, and the push is about to overwrite it
      this._undo_branch = this.slice(this.cur + 1, this.length);

      this.cur++;
      this[this.cur] = toolop as Op;

      //truncate
      this.length = this.cur + 1;
    }

    if (!("toLocked" in ctx)) {
      console.warn("warning: context does not support locking, could lead to undo errors");
    }
    const tctx = ctx.toLocked ? ctx.toLocked() : ctx;

    //if (!(undoflag & UndoFlags.IS_UNDO_ROOT) && !(undoflag & UndoFlags.NO_UNDO)) {
    //tctx = new SavedContext(ctx, ctx.datalib);
    //}

    toolop.execCtx = tctx as ContextCls;
    let gesture: Gesture | undefined;

    try {
      if (pushed) {
        await this._runPhases(toolop, tctx as ContextCls, ["undoPre"]);
      }

      if (handler) {
        const branch = (pushed && this._undo_branch) || [];
        const activityId = activityOn ? toolIdOf(toolop) : 0;
        gesture = new Gesture(toolop, handler, this._gestureStack(), ctx, branch, activityId);
        try {
          await gesture.start({ event, pointers: options?.pointers });
        } catch (error) {
          if (!gesture.closed) {
            gesture.giveBack();
            await this._reportExecError(toolop, tctx as ContextCls, error, "modalStart");
          }
          throw error;
        }
        if (gesture.declined) {
          this._rollbackPush(pushed);
          gesture.abandon();
        }
      } else if (toolop.is_modal && options?.modal !== false) {
        toolop.modal_ctx = ctx as ModalContextCls;

        this.modal_running = true;
        const activityId = activityOn ? toolIdOf(toolop) : 0;
        let cancelled = false;
        let failure: { error: unknown } | undefined;
        const clear = () => {
          this.modal_running = false;
          this.touch();
          // the size was cached while the op was still small; the next ask measures it
          toolop.__memsize = undefined;
          if (activityId) {
            if (failure) {
              toolThrew(activityId, failure.error);
            } else {
              toolEnd(activityId, cancelled ? "cancelled" : "ran");
            }
          }
        };

        // kept here, since a later push replaces _undo_branch
        const branch = this._undo_branch;

        toolop._on_cancel = (tool: this[0]) => {
          if (activityId) {
            cancelled = true;
          }
          if (tool.undoflag & UndoFlags.NO_UNDO) {
            return;
          }
          // queued rather than awaited; modalEnd does not wait on this
          void this.protect("modalCancel", async () => {
            // something pushed since then sits on top; undoing it would undo the wrong op
            if (this[this.cur] !== tool) {
              console.warn("modal cancel: the op is no longer at the head of the stack", tool);
              return;
            }

            await asyncCheck(this[this.cur].undo(ctx as ContextCls));
            this._dropHead(branch ?? []);
          });
        };

        if (event !== undefined) {
          toolop._pointerId = event.pointerId;
          toolop._pointerType = event.pointerType;
        }

        try {
          // Releases the toolstack as soon as the op owns the modal stack. A
          // gesture commits by running another tool before its modalEnd, which
          // would deadlock against a lock held for the whole gesture.
          const modal = toolop.modalStart(ctx as ModalContextCls);
          if (activityId) {
            // swallowed as below, but the tool ends as having thrown
            modal.then(clear, (error: unknown) => {
              failure = { error };
              clear();
            });
            toolStage(activityId, "modal");
          } else {
            modal.then(clear, clear);
          }
        } catch (error) {
          // A synchronous throw never reaches the promise handlers above
          if (activityId) {
            failure = { error };
          }
          clear();
          await this._reportExecError(toolop, tctx as ContextCls, error, "modalStart");
          throw error;
        }
      } else {
        await this._runPhases(toolop, tctx as ContextCls, ["execPre", "exec", "execPost"]);
        toolop.saveDefaultInputs();
      }
    } catch (error) {
      // a macro has ended by now, and stays on the stack if any member ran
      if (!gesture?.closed) {
        this._rollbackPush(pushed);
        gesture?.abandon({ error });
      }
      throw error;
    }
  }

  /**
   * Runs lifecycle steps in order, reporting whichever one throws to the tool
   * before rethrowing. Restoring the stack is left to the caller.
   */
  private async _runPhases(
    toolop: this[0] | ToolOpAny,
    ctx: ContextCls,
    phases: readonly RunnableToolPhase[]
  ): Promise<void> {
    return runToolPhases(toolop as ToolOp<any, any, ContextCls>, ctx, phases, (error, phase) =>
      this._reportExecError(toolop, ctx, error, phase)
    );
  }

  /**
   * Hands a failed step to the tool. A throw from the handler is reported and
   * dropped, so it cannot displace the error the caller is about to see.
   */
  private async _reportExecError(
    toolop: this[0] | ToolOpAny,
    ctx: ContextCls,
    error: unknown,
    phase: ToolExecPhase
  ): Promise<void> {
    try {
      await asyncCheck(toolop.onExecError(ctx, error, phase));
    } catch (hookError) {
      util.print_stack(hookError as Error);
      console.error("onExecError threw; reporting the error it was handed instead");
    }
  }

  /** Drops the tool the current push added and restores the branch it displaced. */
  private _rollbackPush(pushed: boolean): void {
    if (pushed) {
      this._dropHead(this._undo_branch ?? []);
    }
  }

  /** Drops the head and whatever is above it, and puts `branch` back as the redo entries. */
  private _dropHead(branch: readonly ToolOpAny[]): void {
    this.cur--;
    this.length = this.cur + 1;
    for (const item of branch) {
      this.push(item as this[0]);
    }
  }

  /**
   * Ends the gesture `from` as cancelled and starts `next` in `handler` with its pointers:
   * `pointers[0]` is `handler`'s own and the rest are claimed for it already. The pointers stay
   * captured through the gap, and `next` starts once the cancel's undo has run, from the pointers'
   * latest positions. A pointer lifted before `handler` holds them ends the hand-over with nothing
   * started (or ends `handler` as cancelled, if it had begun). Answers whether `handler` is
   * running.
   *
   * `from` may still be an op with `is_modal`, and `next` too when `handler` is undefined.
   */
  async handOver(
    ctx: ModalContextCls,
    from: ToolOpAny | AnyToolHandler,
    next: ToolOpAny,
    handler: AnyToolHandler | undefined,
    pointers: HandedPointer[]
  ): Promise<boolean> {
    let lifted = false;
    const runs = () => (handler ? handler.running : next.modalRunning);
    const stopWatch = watchPointers(pointers, () => {
      lifted ||= !runs();
    });
    const elem = keepModalPointers(from._modalstate as ModalState | undefined);
    const ids = pointers.map((p) => p.pointerId);

    try {
      cancelGesture(from);
      // queued behind the cancel's undo, which the lock runs first
      await this.protect("handOver", async () => {}, false);
      if (lifted) {
        releasePointers(elem, ids);
        return false;
      }

      if (!handler) {
        next._pointerId = pointers[0].pointerId;
        next._pointerType = pointers[0].pointerType;
        next._extraPointerIds = ids.slice(1);
      }
      try {
        await this.execTool(ctx, next as this[0], undefined, handler && { handler, pointers });
      } catch (error) {
        releasePointers(elem, ids);
        throw error;
      }
    } finally {
      stopWatch();
    }

    if (lifted && runs()) {
      cancelGesture(handler ?? next);
      return false;
    }
    return runs();
  }

  async toolCancel(ctx: ContextCls, tool: ToolOp): Promise<void> {
    return this.protect("toolCancel", () => this._toolCancel(ctx, tool));
  }

  private async _toolCancel(ctx: ContextCls, tool: ToolOp): Promise<void> {
    if (tool._was_redo) {
      //also set by toolstack.redo
      //ignore tool cancel requests on redo
      return;
    }

    if (tool !== this[this.cur]) {
      console.warn("toolCancel called in error", this, tool);
      return;
    }

    await this._undo();
    this.length = this.cur + 1;

    if (this._undo_branch !== undefined) {
      for (const item of this._undo_branch) {
        this.push(item as this[0]);
      }
    }
  }

  /**
   * Calls `listener` at the start of every `undo()` and `redo()`, before the history lock is
   * taken, so an edit still open (a slider panel's session) can close first. Returns a remover.
   */
  addHistoryListener(listener: (action: "undo" | "redo") => void): () => void {
    let set = historyListeners.get(this);
    if (set === undefined) {
      set = new Set();
      historyListeners.set(this, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  private _tellHistory(action: "undo" | "redo"): void {
    for (const listener of [...(historyListeners.get(this) ?? [])]) {
      try {
        listener(action);
      } catch (error) {
        console.error("a history listener threw", error);
      }
    }
  }

  async undo(): Promise<void> {
    this._tellHistory("undo");
    if (activityOn) {
      return this._trackedHistory(
        "undo",
        () => this[this.cur],
        () => this._undo()
      );
    }
    return this.protect("undo", () => this._undo());
  }

  private async _undo(): Promise<void> {
    const candidate = this[this.cur];
    if (candidate && !(candidate.undoflag & UndoFlags.IS_UNDO_ROOT)) {
      this._preflight(candidate.execCtx!, candidate, "undo");
    }
    if (this.enforceMemLimit) {
      this.limitMemory(this.memLimit);
    }

    if (this.cur >= 0 && !(this[this.cur].undoflag & UndoFlags.IS_UNDO_ROOT)) {
      const tool = this[this.cur];

      // cur stays put if undo throws: the tool is still the applied head
      await this._runPhases(tool, tool.execCtx!, ["undo"]);

      this.cur--;
    }
  }

  //reruns a tool if it's at the head of the stack
  async rerun(tool?: this[0]): Promise<void> {
    if (activityOn) {
      return this._trackedHistory(
        "rerun",
        () => tool,
        () => this._rerun(tool)
      );
    }
    return this.protect("rerun", () => this._rerun(tool));
  }

  private async _rerun(tool?: this[0]): Promise<void> {
    if (tool && tool === this[this.cur]) this._preflight(tool.execCtx ?? this.ctx, tool, "rerun");
    if (this.enforceMemLimit) {
      this.limitMemory(this.memLimit);
    }

    if (tool && tool === this[this.cur]) {
      tool._was_redo = false;

      if (!tool.execCtx) {
        tool.execCtx = this.ctx;
      }

      // Reversing first, so cur stays put if it throws — the tool is still applied
      await this._runPhases(tool, tool.execCtx, ["undo"]);

      tool._was_redo = true; //also set by toolstack.redo

      try {
        await this._runPhases(tool, tool.execCtx, ["undoPre", "execPre", "exec", "execPost"]);
      } catch (error) {
        // The tool is undone and will not re-run, so it stops being the head
        this.pop_i(this.cur);
        this.cur--;
        throw error;
      }
    } else {
      console.warn("Tool wasn't at head of stack", tool);
    }
  }

  async redo(): Promise<void> {
    this._tellHistory("redo");
    if (activityOn) {
      return this._trackedHistory(
        "redo",
        () => this[this.cur + 1],
        () => this._redo()
      );
    }
    return this.protect("redo", () => this._redo());
  }

  private async _redo(): Promise<void> {
    const candidate = this[this.cur + 1];
    if (candidate) this._preflight(candidate.execCtx ?? this.ctx, candidate, "redo");
    if (this.enforceMemLimit) {
      this.limitMemory(this.memLimit);
    }

    if (this.cur >= -1 && this.cur + 1 < this.length) {
      //console.log("redo!", this.cur, this.length);

      const tool = this[this.cur + 1];
      this.cur++;

      if (!tool.execCtx) {
        tool.execCtx = this.ctx;
      }

      tool._was_redo = true;

      try {
        await this._runPhases(tool, tool.execCtx, ["redo"]);
      } catch (error) {
        // Nothing was reapplied, so cur goes back to the entry before it
        this.cur--;
        throw error;
      }

      tool.saveDefaultInputs();
    }
  }

  save(): number[] {
    const data: number[] = [];
    nstructjs.writeObject(data, this);
    return data;
  }

  async rewind(): Promise<this> {
    return this.protect("rewind", () => this._rewind());
  }

  private async _rewind(): Promise<this> {
    while (this.cur >= 0) {
      const last = this.cur;
      await this._undo();

      //prevent infinite loops
      if (last === this.cur) {
        break;
      }
    }

    return this;
  }

  /**cb is a function(ctx), if it returns the value false then playback stops
   promise will still be fulfilled.

   onstep is a callback, if it returns a promise that promise will be
   waited on, otherwise execution is queue with window.setTimeout().

   Holds the toolstack for the whole playback, so neither callback may run
   another toolstack operation.
   */
  async replay(
    cb?: (ctx: ContextCls) => unknown,
    onStep?: () => unknown | Promise<unknown>,
    rewind?: () => Promise<this>
  ): Promise<unknown> {
    return this.protect("replay", () => this._replay(cb, onStep, rewind));
  }

  private async _replay(
    cb?: (ctx: ContextCls) => unknown,
    onStep?: () => unknown | Promise<unknown>,
    rewind: () => Promise<this> = () => this._rewind()
  ): Promise<unknown> {
    await rewind();

    const start = util.time_ms();

    // A loop rather than a self-calling promise executor: a throw out of the old
    // `next` rejected a promise nobody held, leaving replay's own promise unsettled
    // and the toolstack locked for the life of the page
    for (;;) {
      const last = this.cur;

      if (cb && cb(this.ctx) === false) {
        return undefined;
      }

      if (this.cur < this.length - 1) {
        const tool = this[this.cur + 1];
        this._preflight(tool.execCtx ?? this.ctx, tool, "redo");
        this.cur++;
        if (!tool.execCtx) {
          tool.execCtx = this.ctx;
        }

        try {
          await this._runPhases(tool, tool.execCtx, ["undoPre", "execPre", "exec", "execPost"]);
        } catch (error) {
          // Stop at the entry before the one that failed, so cur matches the model
          this.cur--;
          throw error;
        }
      }

      if (last === this.cur) {
        console.warn("time:", (util.time_ms() - start) / 1000.0);
        return this;
      }

      const ret = onStep ? onStep() : true;

      if (ret instanceof Promise) {
        await ret;
      } else {
        await new Promise<void>((accept) => window.setTimeout(accept));
      }
    }
  }

  loadSTRUCT(reader: StructReader<this>) {
    reader(this);

    for (const item of this._stack!) {
      this.push(item);
    }

    delete this._stack;
    this.touch();
  }

  //note that this makes sure tool classes are registered with nstructjs
  //during save
  _save(): this {
    for (const tool of this) {
      const cls = tool.constructor as unknown as IToolOpConstructor;

      if (!nstructjs.isRegistered(cls)) {
        cls._regWithNstructjs(cls);
      }
    }

    return this;
  }

  /** Remove element at index (Array polyfill) */
  pop_i(idx: number): ToolOp | undefined {
    if (idx < 0 || idx >= this.length) return undefined;
    return this.splice(idx, 1)[0];
  }
}

ToolStack.STRUCT = `
toolsys.ToolStack {
  cur    : int;
  _stack : array(abstract(toolsys.ToolOp)) | this._save();
}
`;
nstructjs.register(ToolStack);
