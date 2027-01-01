import * as events from "../util/events";
import type { ExtraPointerHandlers, HandedPointer } from "../util/extra_pointers";
import type { ContextLike, ToolOpAny } from "../controller/controller_abstract";

/** How a gesture starts: what pressed, and what captures it. */
export interface GestureStart {
  /** The press. A gesture started by a hotkey has none, and hears every pointer. */
  event?: PointerEvent;
  /** The pointers the gesture holds, the first its own. Overrides `event`. */
  pointers?: HandedPointer[];
  /** The element that captures the pointers. Defaults to the screen. */
  elem?: Element;
}

/** How a gesture ended. */
export interface GestureResult {
  cancelled: boolean;
  /** What a step of the gesture threw. It cancelled the gesture, unless members of a macro ran. */
  error?: unknown;
}

/** What a handler bound to an op asks of the toolstack that started it. */
interface GestureLink {
  /** Runs the op's `reexec`, now or once the toolstack is free. */
  apply(): void;
  /** Runs the ending steps, after the handler gave the input back. */
  end(): void;
  /** Hears the handler take the input and give it back. */
  holdsInput(holds: boolean): void;
}

export type AnyToolHandler = ToolHandler<any, any>;
export type ToolHandlerClass = new () => AnyToolHandler;

type OpInputs<Op> = Op extends { inputs: infer Inputs } ? Inputs : never;

// the handlers that hold the input, oldest first
const holding: AnyToolHandler[] = [];

/**
 * The events a handler may take. A method the class does not define leaves its event to the page,
 * so the base class defines none of these. A method may return a promise, which tool activity
 * tracking waits for; any other result is ignored, except that of `on_extrapointerdown`.
 */
interface HandlerEvents extends ExtraPointerHandlers {
  on_pointerdown?(e: PointerEvent): unknown;
  on_pointermove?(e: PointerEvent): unknown;
  on_pointerup?(e: PointerEvent): unknown;
  /** Takes a cancelled pointer in place of `on_cancel`. */
  on_pointercancel?(e: PointerEvent): unknown;
  on_mousedown?(e: MouseEvent): unknown;
  on_mousemove?(e: MouseEvent): unknown;
  on_mouseup?(e: MouseEvent): unknown;
  on_mousewheel?(e: WheelEvent): unknown;
  on_keyup?(e: KeyboardEvent): unknown;
  /** Called by `ToolHandler.onTick` while the handler holds the input. */
  on_tick?(): void;
  /** When true, a finger that starts the gesture may scroll the page, which cancels it. */
  letTouchScroll?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export interface ToolHandler<Op, CTX> extends HandlerEvents {}

/**
 * Receives the events of one gesture, such as a drag, from its start to its end. A handler named
 * as `modal` in an op's `tooldef`, or passed to `execTool` with the op, is bound to that op: it
 * changes the model by writing the op's `inputs` and calling `apply`. One with no op starts
 * itself with `start`.
 *
 * A handler runs one gesture. It may hold pointers into the app while it runs, and drops them in
 * its `end`. Its class can be constructed with no arguments, as a hotkey does.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class ToolHandler<
  Op extends ToolOpAny | undefined = undefined,
  CTX extends ContextLike = ContextLike,
>
  extends events.EventHandler
{
  /** The context the gesture started in, set from its start to its last ending step. */
  ctx: CTX | undefined;
  /** The op the gesture runs, set by the toolstack before `start`. */
  op!: Op;
  /** The pointer the gesture follows. Without one it hears every pointer. */
  ownPointer: { id: number; type: string } | undefined;
  /** The pointers held besides its own as the gesture started. */
  extraPointerIds: number[] = [];
  /** Settles after the last ending step, the undo of a cancelled gesture included. Never rejects. */
  readonly done: Promise<GestureResult>;

  /** Set by the toolstack that starts the gesture. */
  _link: GestureLink | undefined;

  private _running = false;
  private _cancelled = false;
  private _ended = false;
  private _settle!: (result: GestureResult) => void;

  constructor() {
    super();
    this.done = new Promise((resolve) => (this._settle = resolve));
  }

  /** Calls `on_tick` on every handler that holds the input. An app calls it once a frame. */
  static onTick() {
    for (const handler of [...holding]) {
      handler.on_tick?.();
    }
  }

  /** True from the start to the last ending step, so it is still true while `finish` runs. */
  get running(): boolean {
    return this._running;
  }

  /** True once `end` was called, which may come before the gesture could start. */
  get ended(): boolean {
    return this._ended;
  }

  /** True once the gesture has been cancelled. */
  get cancelled(): boolean {
    return this._cancelled;
  }

  /** The inputs of the op. Throws for a handler with no op. */
  get inputs(): OpInputs<Op> {
    if (!this.op) {
      throw new Error("This handler has no op, so it has no inputs");
    }
    return this.op.inputs as OpInputs<Op>;
  }

  /**
   * Takes the input. A subclass makes its checks before calling this, so that one that throws
   * takes nothing, and makes its first `apply` after. Calling `end(true)` instead of this declines
   * to start, without an error.
   *
   * For a handler with an op it runs under the toolstack's lock, so it may not await a call on the
   * toolstack.
   */
  start(ctx: CTX, how: GestureStart = {}): void | Promise<void> {
    if (this._ended) {
      return;
    }
    if (this._running) {
      console.warn("this gesture has started already", this);
      return;
    }

    const [own, ...rest] = how.pointers ?? (how.event ? [how.event] : []);
    this._begin(ctx);
    this.extraPointerIds = rest.map((p) => p.pointerId);

    const elem = how.elem ?? (ctx as unknown as { screen: Element }).screen;
    if (own !== undefined) {
      this.ownPointer = { id: own.pointerId, type: own.pointerType };
      this.pushPointerModal(elem, own.pointerId, own.pointerType, this.extraPointerIds);
    } else {
      this.pushModal(elem);
    }
    holding.push(this);
    this._link?.holdsInput(true);
  }

  /**
   * Makes the model match the op's inputs, by the op's `reexec`. It runs at once when the
   * toolstack is free. Otherwise it runs once when the toolstack is free again, with the inputs as
   * they are then.
   */
  apply() {
    if (!this._link) {
      throw new Error("This handler has no op to apply");
    }
    if (!this._ended) {
      this._link.apply();
    }
  }

  /** Ends the gesture and gives the input back at once. Does nothing the second time. */
  end(cancelled = false) {
    if (!this._endAs(cancelled)) {
      return;
    }

    if (this._link) {
      this._link.end();
    } else {
      this._stop();
      this._settled();
    }
  }

  /** Enter and Space end the gesture and Escape cancels it. An override need not call this. */
  on_keydown(e: KeyboardEvent): unknown {
    if (e.key === "Enter" || e.key === " ") {
      this.end(false);
    } else if (e.key === "Escape") {
      this.end(true);
    }
    return undefined;
  }

  /** Called when the browser cancels the pointer and there is no `on_pointercancel`. */
  on_cancel(_e?: Event) {
    this.end(true);
  }

  /** Marks the gesture as running. */
  _begin(ctx: CTX) {
    this.ctx = ctx;
    this._running = true;
  }

  /** Marks the gesture as ended and gives the input back. False if it had ended already. */
  _endAs(cancelled: boolean): boolean {
    if (this._ended) {
      return false;
    }
    this._ended = true;
    this._cancelled = cancelled;
    this._giveBack();
    return true;
  }

  /** Notes that a step of the gesture threw, which cancels it. Called by the toolstack. */
  _fail() {
    this._ended = this._cancelled = true;
    this._giveBack();
  }

  /** The last ending step, after which nothing here holds the app. */
  _stop() {
    this._running = false;
  }

  /** Drops the context and settles `done`, after `_stop`. */
  _settled(error?: { error: unknown }) {
    this.ctx = undefined;
    this._settle({ cancelled: this._cancelled, ...error });
  }

  private _giveBack() {
    const at = holding.indexOf(this);
    if (at < 0) {
      return;
    }
    holding.splice(at, 1);
    this.popModal();
    this._link?.holdsInput(false);
  }
}
