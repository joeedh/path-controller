// Runs the gestures of a macro's members, one after another. Internal to toolsys, and not
// re-exported by index.ts
import type { ContextLike, ToolOpAny } from "../controller/controller_abstract";
import type { Gesture, MemberEnd } from "./gesture";
import { ToolHandler, type AnyToolHandler } from "./toolhandler";
import type { ToolMacro } from "./toolmacro";

/**
 * The handler of a macro in which some member has one. It takes no input itself: it runs the
 * members in order, and the handler of the member that is running takes the input. All its steps
 * run under the toolstack's lock.
 */
export class MacroHandler extends ToolHandler<ToolMacro<any>> {
  /** The handler of the member whose gesture is starting or running. */
  private _member: AnyToolHandler | undefined;
  private _starting = true;
  /** What a member threw, once the macro has ended for it. */
  private _failure: { error: unknown } | undefined;

  // the toolstack starts every macro through a Gesture
  private get _gesture() {
    return this._link as Gesture;
  }

  override async start(ctx: ContextLike) {
    if (this.ended) {
      return;
    }
    this._begin(ctx);

    await this._run(() => {
      // a macro cannot load its defaults in its constructor, as other tools do
      this.op.loadDefaults(false);
      this.op._ran = 0;
      return this._advance();
    });
    this._starting = false;
    // set too when a macro inside this one started and ended, and a later member then threw
    if (this._failure) {
      throw this._failure.error;
    }
  }

  /** Applies the member whose gesture is running. */
  override apply() {
    this._member?.apply();
  }

  /**
   * Ends the gesture of the member that is running, after which the macro goes on. A cancel ends
   * the macro as well, undoing the members that ran.
   */
  override end(cancelled = false) {
    if (!this._link) {
      super.end(cancelled);
      return;
    }
    if (cancelled) {
      this._endAs(true);
    }
    this._member?.end(cancelled);
  }

  /** Runs `steps`, then ends the macro unless they answer that a member's gesture has started. */
  private async _run(steps: () => Promise<boolean>) {
    try {
      if (await steps()) {
        return;
      }
    } catch (error) {
      this._failure = { error };
    }
    this._setMember();
    this._endAs(false);
    await this._gesture.endHeld(this.op.ranTools.length > 0, this._failure);
  }

  private _setMember(tool?: ToolOpAny, handler?: AnyToolHandler) {
    this.op._active = tool;
    this._member = handler;
  }

  /** Runs the members from the next one on. Answers true once one has started a gesture. */
  private async _advance(): Promise<boolean> {
    const { op } = this;
    while (!this.cancelled && op.ranTools.length < op.tools.length) {
      const tool = op.tools[op.ranTools.length];
      const cls = tool.handlerClass();
      if (cls) {
        const handler = new cls();
        this._setMember(tool, handler);
        return this._gesture.startMember(tool, handler, (end) => this._memberEnded(tool, end));
      }
      await op._runMember(tool, op.execCtx ?? this.ctx!);
      this._count(tool);
    }
    return false;
  }

  /** Counts `tool` as run and passes its results on. */
  private _count(tool: ToolOpAny) {
    this.op._ran = this.op.ranTools.length + 1;
    this.op._do_connections(tool);
  }

  private async _memberEnded(tool: ToolOpAny, { cancelled, ran, failure }: MemberEnd) {
    this._setMember();
    await this._run(async () => {
      if (ran) {
        this._count(tool);
      }
      if (failure) {
        throw failure.error;
      }
      if (cancelled || (tool as Partial<ToolMacro<any>>).endedEarly) {
        return false;
      }
      if (!this._gesture.isHead()) {
        console.warn("the macro is no longer at the head of the stack, so it ends here", this.op);
        return false;
      }
      return this._advance();
    });
    // a member's gesture logs what it threw, and execTool passes on what is thrown as it starts
    if (this._failure && !failure && !this._starting) {
      console.error(this._failure.error);
    }
  }
}
