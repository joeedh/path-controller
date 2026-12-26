// Runs a gesture for the toolstack, from its handler's start to its last ending step. Internal to
// toolsys, and not re-exported by index.ts
import type { ContextLike, ToolOpAny } from "../controller/controller_abstract";
import type { AnyToolHandler, GestureStart } from "./toolhandler";
import { UndoFlags, type ToolExecPhase } from "./toolop";
import { activityOn, toolBegin, toolEnd, toolHoldsInput, toolStage, toolThrew } from "./activity";

/** What `execTool` takes beside the op and the press. */
export interface ToolStartOptions {
  /** The handler to run the gesture with, in place of a new one of the op's handler class. */
  handler?: AnyToolHandler;
  /** The pointers the gesture holds as it starts, the first its own. Overrides the event. */
  pointers?: GestureStart["pointers"];
  /** False runs the op once from its inputs, as an op with no handler runs. */
  modal?: boolean;
}

/** What a gesture needs of the toolstack that runs it. */
export interface GestureStack {
  /** Takes the lock if it is free, and returns what releases it. */
  claim(label: string): (() => void) | undefined;
  /** Runs `cb` under the lock, once it is free. */
  protect(label: string, cb: () => Promise<void>, changes?: boolean): Promise<void>;
  /** Whether `op` is the entry the next undo would undo. */
  isHead(op: ToolOpAny): boolean;
  /** Whether the gesture of `op` is running, which a reset of the stack ends. */
  isOpen(op: ToolOpAny): boolean;
  /** Drops `op` from the head and puts `branch` back as the redo entries. */
  drop(branch: readonly ToolOpAny[]): void;
  report(op: ToolOpAny, ctx: ContextLike, error: unknown, phase: ToolExecPhase): Promise<void>;
  touch(): void;
  opened(gesture: Gesture): void;
  closed(gesture: Gesture): void;
}

/** How the gesture of a macro's member ended. */
export interface MemberEnd {
  cancelled: boolean;
  /** Whether the macro's undo has to cover the member. */
  ran: boolean;
  failure?: { error: unknown };
}

/**
 * Runs `steps` in order, waiting only where one yields a promise, so that steps with nothing to
 * wait for finish before this returns.
 */
function drive(
  steps: Generator<unknown, void, void>,
  resume: () => IteratorResult<unknown, void> = () => steps.next()
): void | Promise<void> {
  for (let at = resume(); !at.done; at = steps.next()) {
    if (at.value instanceof Promise) {
      return at.value.then(
        () => drive(steps),
        (error: unknown) => drive(steps, () => steps.throw(error))
      );
    }
  }
}

/** One gesture of one op on the toolstack. */
export class Gesture implements NonNullable<AnyToolHandler["_link"]> {
  /** True when the handler ended before it took the input. */
  declined = false;

  private readonly _pushed: boolean;
  private _starting = true;
  private _applied = false;
  /** An `apply` that waits for the lock. */
  private _due = false;
  /** The re-run that has not finished. */
  private _rerun: Promise<void> | undefined;
  private _failure: { error: unknown } | undefined;
  /** What an async re-run threw that `start` asked for. */
  private _startFailure: { error: unknown } | undefined;
  private _failedIn: ToolExecPhase = "reexec";
  /** For a macro that has ended, whether any member ran. */
  private _kept: boolean | undefined;
  /** True for a cancelled op that was not undone. */
  private _left = false;
  private _closed = false;

  /**
   * @param branch the redo entries the op's push displaced
   * @param activityId the op's id while tool activity is tracked, or 0
   * @param then for a member of a macro, what runs after its ending steps, under the same lock
   */
  constructor(
    readonly op: ToolOpAny,
    readonly handler: AnyToolHandler,
    private readonly _stack: GestureStack,
    private readonly _ctx: ContextLike,
    private readonly _branch: readonly ToolOpAny[],
    private readonly _activityId: number,
    private readonly _then?: (end: MemberEnd) => Promise<void>
  ) {
    this._pushed = !(op.undoflag & UndoFlags.NO_UNDO);
  }

  /** True once the last ending step has run. */
  get closed(): boolean {
    return this._closed;
  }

  /** Whether the next undo would undo this op. One with no undo has only to be running still. */
  isHead(): boolean {
    return this._pushed ? this._stack.isHead(this.op) : this._stack.isOpen(this.op);
  }

  /** Starts the handler, under the lock the caller holds. A throw is left for `abandon`. */
  async start(how: GestureStart) {
    const { handler } = this;
    handler.op = this.op;
    handler._link = this;
    if (this._activityId) {
      toolStage(this._activityId, "modal");
    }
    this._stack.opened(this);

    await handler.start(this._ctx, how);
    // the re-runs of an async `reexec` that `start` asked for, which may have ended meanwhile
    while (this._rerun || this._due || this._startFailure) {
      await this._rerun;
      if (this._startFailure) {
        throw this._startFailure.error;
      }
      const due = this._due;
      this._due = false;
      if (due && !handler.cancelled) {
        this._track(this._reexec());
      }
    }
    this._starting = false;
    this.declined = !handler.running && !this._closed;
  }

  /**
   * Starts the gesture of `op`, a member of the macro this gesture runs, under the lock the caller
   * holds. Answers whether it started. The member hears every pointer, since the press may have
   * lifted while an earlier member ran. The macro is the entry on the stack.
   */
  async startMember(
    op: ToolOpAny,
    handler: AnyToolHandler,
    then: (end: MemberEnd) => Promise<void>
  ): Promise<boolean> {
    const id = activityOn ? toolBegin("exec", op, this.op, "running") : 0;
    const ctx = this.op.execCtx ?? this._ctx;
    // a macro inside this one hands its members the same locked context
    op.execCtx = ctx;
    try {
      await op.undoPre(ctx);
    } catch (error) {
      if (id) {
        toolThrew(id, error);
      }
      throw error;
    }

    const stack = { ...this._stack, isHead: () => this.isHead(), drop() {} };
    const member = new Gesture(op, handler, stack, this._ctx, [], id, then);
    try {
      await member.start({});
    } catch (error) {
      if (!member.closed) {
        member.giveBack();
        await stack.report(op, this._ctx, error, "modalStart");
        member.abandon({ error });
      }
      throw error;
    }
    if (member.declined) {
      member.abandon();
    }
    this._stack.touch();
    return !member.declined;
  }

  /**
   * Ends the gesture of a macro, under the lock the caller holds.
   * @param kept whether any member ran, so that the macro stays on the stack
   * @param failure what a member threw
   */
  async endHeld(kept: boolean, failure?: { error: unknown }) {
    if (this._closed) {
      return;
    }
    this._applied = this._kept = kept;
    this._failure = failure;
    this._failedIn = this._starting ? "modalStart" : "exec";
    await drive(this._endSteps());
    this._settle();
  }

  /** Takes the input back from a handler whose start threw. */
  giveBack() {
    this.handler._fail();
  }

  /** Ends a gesture that did not start, once the toolstack has dropped its entry. */
  abandon(failure?: { error: unknown }) {
    this._starting = false;
    this._failure = failure;
    this.handler._fail();
    this._report();
    this._close();
    this._settle();
  }

  holdsInput(holds: boolean) {
    if (this._activityId) {
      toolHoldsInput(this.op, holds);
    }
  }

  apply() {
    if (this._due) {
      return;
    }
    if (this._starting) {
      if (this._rerun) {
        this._due = true;
      } else {
        const rerun = this._reexec();
        this._track(rerun);
        rerun?.catch((error: unknown) => (this._startFailure = { error }));
      }
      return;
    }

    const release = this._stack.claim("applyTool");
    if (!release) {
      this._due = true;
      void this._stack.protect("applyTool", async () => this._applyDue(), false);
      return;
    }

    let rerun: void | Promise<void>;
    try {
      rerun = this._reexec();
    } catch (error) {
      release();
      this._threw(error);
      return;
    }
    if (rerun) {
      this._track(rerun);
      rerun.then(release, (error: unknown) => {
        release();
        this._threw(error);
      });
    } else {
      release();
    }
  }

  end() {
    if (this._closed || (this._starting && !this.handler.running)) {
      return;
    }
    if (this.handler.cancelled) {
      // its turn at the lock may come before the ending steps
      this._due = false;
    }

    // nothing to undo and nothing running, so a preview need not wait for the commit it queued
    if (!this._pushed && !this._due && !this._rerun && !this._then) {
      const steps = drive(this._endSteps());
      if (steps) {
        void steps.then(() => this._settle());
      } else {
        this._settle();
      }
      return;
    }

    const release = this._stack.claim("endTool");
    if (!release) {
      void this._stack
        .protect("endTool", async () => drive(this._endSteps()))
        .then(() => this._settle());
      return;
    }
    const settle = () => {
      release();
      this._settle();
    };
    const steps = drive(this._endSteps());
    if (steps) {
      void steps.then(settle);
    } else {
      settle();
    }
  }

  private async _applyDue() {
    if (!this._due || this._closed) {
      return;
    }
    this._due = false;
    try {
      const rerun = this._reexec();
      this._track(rerun);
      await rerun;
    } catch (error) {
      this._threw(error);
    }
  }

  private _reexec(): void | Promise<void> {
    if (this._pushed && !this._stack.isHead(this.op)) {
      console.warn("apply: the op is no longer at the head of the stack", this.op);
      return;
    }
    this._applied = true;
    return this.op.reexec(this._ctx);
  }

  private _track(rerun: void | Promise<void>) {
    if (!rerun) {
      return;
    }
    this._rerun = rerun;
    const done = () => {
      if (this._rerun === rerun) {
        this._rerun = undefined;
      }
    };
    rerun.then(done, done);
  }

  /** Cancels the gesture for what a re-run threw. */
  private _threw(error: unknown) {
    if (this._failure || this._closed) {
      return;
    }
    console.error(error);
    this._failure = { error };
    if (this.handler.cancelled || !this.handler.running) {
      return;
    }
    this.handler.end(true);
  }

  private *_endSteps(): Generator<unknown, void, void> {
    if (this._closed) {
      return;
    }
    const { op, handler } = this;
    try {
      if (this._failure) {
        // a re-run threw after `end(false)` was called as well
        if (!this._kept) {
          handler._fail();
        }
        yield this._reportError(this._failure.error, this._failedIn);
      }
      if (!handler.cancelled) {
        yield* this._commitSteps();
      }
      if (handler.cancelled) {
        yield* this._cancelSteps();
      } else {
        // a member's inputs are saved as the macro's
        if (!this._then && !this._failure) {
          op.saveDefaultInputs();
        }
        // cached while the op was still small; the next ask measures it
        op.__memsize = undefined;
        this._report();
        if (this._pushed && !this._applied && this._stack.isHead(op)) {
          this._stack.drop(this._branch);
        }
      }
    } catch (error) {
      console.error(error);
      this._failure ??= { error };
      this._report();
    }
    this._close();

    if (this._then) {
      this._settle();
      const { cancelled } = handler;
      const ran = cancelled ? this._left : (this._kept ?? true);
      yield this._then({ cancelled, ran, failure: this._failure });
    }
  }

  private *_commitSteps(): Generator<unknown, void, void> {
    let phase: ToolExecPhase = "reexec";
    try {
      if (this._due) {
        this._due = false;
        yield this._reexec();
      }
      phase = "finish";
      yield this.op.finish?.(this._ctx, false);
    } catch (error) {
      console.error(error);
      this._failure ??= { error };
      this.handler._fail();
      yield this._reportError(error, phase);
    }
  }

  private *_cancelSteps(): Generator<unknown, void, void> {
    const { op } = this;
    this._due = false;
    try {
      yield op.finish?.(this._ctx, true);
    } catch (error) {
      console.error(error);
      this._failure ??= { error };
      yield this._reportError(error, "finish");
    }
    this._report();

    if (!this._pushed) {
      return;
    }
    // something pushed since then sits on top; undoing it would undo the wrong op
    if (!this._stack.isHead(op)) {
      console.warn("cancel: the op is no longer at the head of the stack", op);
      this._left = true;
      return;
    }
    try {
      yield op.undo(this._ctx);
    } catch (error) {
      // the entry stays, since the op is still applied
      console.error(error);
      this._failure ??= { error };
      this._left = true;
      yield this._reportError(error, "undo");
      return;
    }
    this._stack.drop(this._branch);
  }

  private _reportError(error: unknown, phase: ToolExecPhase) {
    return this._stack.report(this.op, this._ctx, error, phase);
  }

  /** Ends the tool's activity event. A second call does nothing. */
  private _report() {
    if (!this._activityId) {
      return;
    }
    if (this._failure) {
      toolThrew(this._activityId, this._failure.error);
    } else {
      toolEnd(this._activityId, this.handler.cancelled ? "cancelled" : "ran");
    }
  }

  private _close() {
    if (this._closed) {
      return;
    }
    this._closed = true;
    this.handler._stop();
    this._stack.closed(this);
    this._stack.touch();
  }

  private _settle() {
    this.handler._settled(this._failure);
  }
}

/** The handler `toolop` is to be started with, or undefined when it runs headless. */
export function handlerFor(
  toolop: ToolOpAny,
  options: ToolStartOptions | undefined
): AnyToolHandler | undefined {
  const cls = options?.modal === false ? undefined : toolop.handlerClass();
  if (cls === undefined) {
    if (options?.handler) {
      throw new Error(`${toolop.constructor.name} runs no gesture, so it takes no handler`);
    }
    return undefined;
  }
  return options?.handler ?? new cls();
}
