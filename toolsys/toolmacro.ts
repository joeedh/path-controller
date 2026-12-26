"use strict";
import nstructjs from "../util/struct";

import { StructableClass, StructReader } from "../util/nstructjs";
import { ToolPropertyBase } from "./toolprop";
import { CanRunResult, IToolOpConstructor, ResolvedToolDef, ToolDef, ToolOp } from "./toolop";
import { ContextLike, ToolOpAny } from "../controller/controller_abstract";
import { defaultRegistry, defaultsFor, registryOf } from "./toolregistry";
import { activityOn, toolBegin, toolEnd, toolThrew } from "./activity";
import { MacroHandler } from "./macrohandler";
import type { ToolHandlerClass } from "./toolhandler";

/** The default registry's generated macro classes, by identity. */
export const MacroClasses: Record<string, MacroClassType> = defaultRegistry.macros;

/** Namespaces every generated macro key, keeping it apart from an authored toolpath. */
const MACRO_PREFIX = "macro.";

/** Joins the parts within one section of a macro key. */
const MACRO_SEP = "$";

/** Separates a macro key's sections: members, the subclass toolpath, then input names. */
const MACRO_SECTION = "$$";

/**
 * Builds the key that identifies a macro's shape, and doubles as its toolpath.
 *
 * Every part is a JS identifier — class names, input names, the dotted segments of a
 * subclass toolpath — so `$` separates them while the whole key stays a single datapath
 * segment. That is what lets `container.toolPanel` bind a macro's saved defaults, since it
 * resolves `toolDefaults.<toolpath>.<apiname>` like any other tool's.
 *
 * The sections matter: without them a key could not tell members from inputs, so a macro
 * over `[A, B]` taking nothing collided with one over `[A]` taking `B`.
 */
function macroKey(members: string[], subclassPath: string | undefined, inputs: string[]): string {
  const sections = [members];

  if (subclassPath !== undefined) {
    sections.push(subclassPath.split(".").filter((part) => part.length > 0));
  }

  sections.push(inputs);

  for (const section of sections) {
    for (const part of section) {
      // Legal in an identifier, so it cannot be ruled out — but it would merge two shapes
      if (part.includes(MACRO_SEP)) {
        console.warn(
          `Macro key part "${part}" carries a "${MACRO_SEP}"; ` +
            "two macro shapes may end up sharing one set of defaults"
        );
      }
    }
  }

  return MACRO_PREFIX + sections.map((section) => section.join(MACRO_SEP)).join(MACRO_SECTION);
}

const asyncCheck = async (p: unknown) => (p instanceof Promise ? await p : undefined);

/** Runtime-generated macro class shape */
export type MacroClassType = (new () => ToolOp) & {
  __tooldef: Record<string, unknown>;
  ready: boolean;
  _macroTypeId?: number;
  tooldef(): ToolDef;
  _getFinalToolDef(): ResolvedToolDef;
  name: string;
  STRUCT?: string;
};

/* ------------------------------------------------------------------ */
/*  ToolMacro                                                         */
/* ------------------------------------------------------------------ */

interface ConnectCB {
  srctool: ToolOp;
  dsttool: ToolOp;
  callback: (src: ToolOp, dst: ToolOp) => void;
  thisvar: unknown;
}

export class MacroLink {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
    toolsys.MacroLink {
      source         : int;
      dest           : int;
      sourcePropKey  : string;
      destPropKey    : string;
      sourceProps    : string;
      destProps      : string;
    }
    `
  );

  source: number;
  dest: number;
  sourceProps: string;
  destProps: string;
  sourcePropKey: string;
  destPropKey: string;

  constructor(
    sourcetool_idx?: number,
    srckey?: string,
    srcprops: string = "outputs",
    desttool_idx?: number,
    dstkey?: string,
    dstprops: string = "inputs"
  ) {
    // note: nstructjs requires constructors take no required arguments
    this.source = sourcetool_idx ?? -1;
    this.dest = desttool_idx ?? -1;

    this.sourceProps = srcprops;
    this.destProps = dstprops;

    this.sourcePropKey = srckey ?? "";
    this.destPropKey = dstkey ?? "";
  }

  loadSTRUCT(reader: StructReader<this>) {
    reader(this);
  }
}

/** The first refusal among `results`, or true when every one of them allows. */
function firstRefusal(results: CanRunResult[]): CanRunResult {
  return results.find((result) => result !== true) ?? true;
}

export class ToolMacro<CTX extends ContextLike, ModalCTX extends CTX = CTX> extends ToolOp<
  any,
  any,
  CTX,
  ModalCTX
> {
  static override STRUCT: string;
  // Flag indicating this class is a ToolMacro
  // used to break a cyclical dependency between ToolMacro and ToolOp
  static _IsToolMacro = true;

  tools: ToolOp[];
  connects: ConnectCB[];
  connectLinks: MacroLink[];
  /** How many members ran, counted when the macro has a gesture. Not saved. */
  _ran: number | undefined;
  /** The member whose gesture is running, which an undo during it covers. */
  _active: ToolOpAny | undefined;
  private _macro_class: MacroClassType | undefined;

  constructor() {
    super();

    this.tools = [];
    this.connects = [];
    this.connectLinks = [];

    this._macro_class = undefined;
  }

  static override tooldef(): ToolDef {
    return {
      uiname: "Tool Macro",
    };
  }

  /**
   * Refused if any step is, with that step's sentence. An empty macro is allowed; it runs
   * nothing.
   *
   * toolop is an optional instance of this class, may be undefined
   */
  static override canRun(
    ctx: ContextLike,
    toolop?: ToolOp | undefined
  ): CanRunResult | Promise<CanRunResult> {
    const tools = (toolop as ToolMacro<ContextLike> | undefined)?.tools;
    if (!tools?.length) {
      return true;
    }

    const answers = tools.map((tool) =>
      (tool.constructor as unknown as IToolOpConstructor).canRun(ctx, tool)
    );

    if (answers.some((answer) => answer instanceof Promise)) {
      return Promise.all(answers).then(firstRefusal);
    }

    return firstRefusal(answers as CanRunResult[]);
  }

  /**
   * The members that ran, which are the ones that undo, redo and a rerun cover. All of them for a
   * macro with no gesture, or one that has not run or was loaded from a file.
   */
  get ranTools(): ToolOp[] {
    return this._ran === undefined ? this.tools : this.tools.slice(0, this._ran);
  }

  /** Whether some member did not run, in this macro or in one inside it. */
  get endedEarly(): boolean {
    return (
      this.ranTools.length < this.tools.length ||
      this.tools.some((tool) => tool instanceof ToolMacro && tool.endedEarly)
    );
  }

  /** Whether `prop` is an input of a member that did not run, which a rerun would not read. */
  isUnusedInput(prop: ToolPropertyBase): boolean {
    const ran = this.ranTools.length;
    return this.tools.some((tool, i) =>
      i < ran
        ? tool instanceof ToolMacro && tool.isUnusedInput(prop)
        : Object.values(tool.inputs).includes(prop)
    );
  }

  /** A macro runs a gesture when any member does. */
  override handlerClass(): ToolHandlerClass | undefined {
    return this.tools.some((tool) => tool.handlerClass()) ? MacroHandler : undefined;
  }

  _getTypeClass(): MacroClassType {
    if (this._macro_class?.ready) {
      return this._macro_class;
    }

    const registry = registryOf(this.constructor as unknown as IToolOpConstructor);

    if (!this._macro_class) {
      this._macro_class = class MacroTypeClass extends ToolOp {
        static override tooldef(): ToolDef {
          return (this as unknown as MacroClassType).__tooldef as unknown as ToolDef;
        }
      } as unknown as MacroClassType;

      this._macro_class.__tooldef = {
        toolpath: (this.constructor as unknown as IToolOpConstructor).tooldef().toolpath || "",
      };
      this._macro_class.ready = false;

      // Nothing else would: a macro type class never passes through register()
      registry.stamp(this._macro_class);
    }

    if (!this.tools || this.tools.length === 0) {
      /* We've been invoked by ToolOp constructor,
       *  for now just return an empty class  */
      return this._macro_class;
    }

    const members = this.tools.map((tool) => tool.constructor.name);
    const inputNames = Object.keys(this.inputs);

    /* Handle child classes of ToolMacro */
    const subclassPath =
      this.constructor === ToolMacro
        ? undefined
        : ((this.constructor as unknown as IToolOpConstructor).tooldef().toolpath ?? "");

    const key = macroKey(members, subclassPath, inputNames);

    if (key in registry.macros) {
      this._macro_class = registry.macros[key];
      return this._macro_class;
    }

    let name = "Macro(";
    let i = 0;

    for (const tool of this.tools) {
      const def = (tool.constructor as unknown as IToolOpConstructor).tooldef();

      if (i > 0) {
        name += ", ";
      }

      if (def.uiname) {
        name += def.uiname;
      } else if (def.toolpath) {
        name += def.toolpath;
      } else {
        name += tool.constructor.name;
      }

      i++;
    }

    const inputs: Record<string, ToolPropertyBase> = {};
    const selfInputs = this.inputs;

    for (const k in selfInputs) {
      inputs[k] = selfInputs[k].copy().clearEventCallbacks();
      inputs[k].wasSet = false;
    }

    const tdef: Record<string, unknown> = {
      uiname  : name,
      toolpath: key,
      inputs,
      outputs: {},
      modal  : this.handlerClass(),
    };

    const cls = this._macro_class;
    cls.__tooldef = tdef;
    // Type ids stay process-wide even where the macro does not: two registries handing
    // out the same id would collide in a saved file
    cls._macroTypeId = defaultRegistry.macroIdGen++;
    cls.ready = true;

    // An api names a struct after the class it maps, and every generated class would
    // otherwise answer "MacroTypeClass" and collide with the last macro's struct
    Object.defineProperty(cls, "name", { value: key, configurable: true });

    /*
    let cls = {
      name : key,
      tooldef() {
        return tdef
      },
      _getFinalToolDef() {
        return this.tooldef();
      }
    };//*/

    registry.macros[key] = cls;

    // Generation is the only way a macro reaches a registry, so it is where an api has
    // to hear that its merged table is behind. Seeding is deliberately left to the first
    // save: a seeded value would satisfy hasDefault and overwrite the member's own
    // toolpath default at loadDefaults, which is the seed half of the macro policy
    registry.notifyToolPaths();

    return cls;
  }

  override saveDefaultInputs(): this {
    const inputs = this.inputs;

    for (const k in inputs) {
      const prop = inputs[k];

      if (prop.access.saveLastValue && !this.isUnusedInput(prop)) {
        const cls = this._getTypeClass();
        defaultsFor(cls).set(cls, k, prop);
      }
    }

    return this;
  }

  override hasDefault(toolprop: ToolPropertyBase, key: string = toolprop.apiname ?? ""): boolean {
    const cls = this._getTypeClass();
    return defaultsFor(cls).has(cls, key, toolprop);
  }

  override getDefault(toolprop: ToolPropertyBase, key: string = toolprop.apiname ?? ""): unknown {
    const cls = this._getTypeClass();
    const defaults = defaultsFor(cls);

    if (defaults.has(cls, key, toolprop)) {
      return defaults.get(cls, key, toolprop);
    } else {
      return toolprop.getValue();
    }
  }

  connect(
    srctool: ToolOp,
    srcoutput: string | ((src: ToolOp, dst: ToolOp) => void),
    dsttool: ToolOp | unknown,
    dstinput?: string | unknown,
    srcprops: string = "outputs",
    dstprops: string = "inputs"
  ): this {
    if (typeof dsttool === "function") {
      return this.connectCB(
        srctool,
        srcoutput as unknown as ToolOp,
        dsttool as (src: ToolOp, dst: ToolOp) => void,
        dstinput
      );
    }

    const i1 = this.tools.indexOf(srctool);
    const i2 = this.tools.indexOf(dsttool as ToolOp);

    if (i1 < 0 || i2 < 0) {
      throw new Error("tool not in macro");
    }

    //remove linked properties from this.inputs
    const selfInputs = this.inputs;

    if (srcprops === "inputs") {
      const tool = this.tools[i1];
      const toolInputs = tool.inputs as any;

      const prop = toolInputs[srcoutput as string] as ToolPropertyBase;
      if (prop === selfInputs[srcoutput as string]) {
        delete selfInputs[srcoutput as string];
      }
    }

    if (dstprops === "inputs") {
      const tool = this.tools[i2];
      const toolInputs = tool.inputs as any;
      const prop = toolInputs[dstinput as string] as ToolPropertyBase;

      if (selfInputs[dstinput as string] === prop) {
        delete selfInputs[dstinput as string];
      }
    }

    this.connectLinks.push(
      new MacroLink(i1, srcoutput as string, srcprops, i2, dstinput as string, dstprops)
    );
    return this;
  }

  connectCB(
    srctool: ToolOp,
    dsttool: ToolOp,
    callback: (src: ToolOp, dst: ToolOp) => void,
    thisvar: unknown
  ): this {
    this.connects.push({
      srctool : srctool,
      dsttool : dsttool,
      callback: callback,
      thisvar : thisvar,
    });

    return this;
  }

  add(tool: ToolOpAny): this {
    if (tool.is_modal) {
      throw new Error(
        `${tool.constructor.name} sets is_modal; a macro runs the gesture of a tool with a handler`
      );
    }

    const toolInputs = tool.inputs as any;
    const selfInputs = this.inputs as any;

    for (const k in toolInputs) {
      const prop = toolInputs[k];

      if (!prop.access.private) {
        selfInputs[k] = prop;
      }
    }

    this.tools.push(tool);

    return this;
  }

  _do_connections(_tool: ToolOp): void {
    const i = this.tools.indexOf(_tool);

    // type erase tool
    const tool = _tool as any;
    for (const c of this.connectLinks) {
      if (c.source === i) {
        const tool2 = this.tools[c.dest] as any;
        tool2[c.destProps][c.destPropKey].setValue(tool[c.sourceProps][c.sourcePropKey].getValue());
      }
    }

    for (const c2 of this.connects) {
      if (c2.srctool === tool) {
        c2.callback.call(c2.thisvar, c2.srctool, c2.dsttool);
      }
    }
  }

  override loadDefaults(force: boolean = true): this {
    return super.loadDefaults(force);
  }

  override historyPreflight(ctx: CTX, action: "exec" | "fold" | "undo" | "redo" | "rerun") {
    for (const tool of action === "exec" ? this.tools : this.ranTools) {
      const refusal = tool.historyPreflight(tool.execCtx ?? ctx, action);
      if (refusal) return refusal;
    }
    return undefined;
  }

  override async exec(ctx: CTX): Promise<void> {
    //macros obviously can't call loadDefaults in the constructor
    //like normal tool ops can.
    //note that this will detect if the user changes property values

    this.loadDefaults(false);

    for (const tool of this.ranTools) {
      if (activityOn) {
        await this._runMember(tool, ctx);
      } else {
        await asyncCheck(tool.undoPre(ctx));
        await asyncCheck(tool.execPre(ctx));
        await asyncCheck(tool.exec(ctx));
        await asyncCheck(tool.execPost(ctx));
      }
      this._do_connections(tool);
    }
  }

  /** Runs one member with no gesture, reported as a tool inside the macro. */
  async _runMember(tool: ToolOpAny, ctx: CTX): Promise<void> {
    const id = activityOn ? toolBegin("exec", tool, this, "running", true) : 0;
    try {
      await asyncCheck(tool.undoPre(ctx));
      await asyncCheck(tool.execPre(ctx));
      await asyncCheck(tool.exec(ctx));
      await asyncCheck(tool.execPost(ctx));
    } catch (error) {
      if (id) {
        toolThrew(id, error);
      }
      throw error;
    }
    if (id) {
      toolEnd(id, "ran");
    }
  }

  override calcUndoMem(_ctx: CTX): number {
    let tot = 0;

    for (const tool of this.ranTools) {
      tot += tool.calcUndoMem(_ctx);
    }

    return tot;
  }

  override calcMemSize(ctx: CTX): number {
    let tot = 0;

    for (const tool of this.ranTools) {
      tot += tool.calcMemSize(ctx);
    }

    return tot;
  }

  override undoPre(): void {
    return; //undoPre is handled in exec() or by MacroHandler
  }

  override async undo(ctx: CTX): Promise<void> {
    const ran = this._active ? [...this.ranTools, this._active] : [...this.ranTools];
    for (const tool of ran.reverse()) {
      await asyncCheck(tool.undo(ctx));
    }
  }
}

ToolMacro.STRUCT =
  nstructjs.inherit(
    ToolMacro as unknown as StructableClass,
    ToolOp as unknown as StructableClass,
    "toolsys.ToolMacro"
  ) +
  `
  tools        : array(abstract(toolsys.ToolOp));
  connectLinks : array(toolsys.MacroLink);
}
`;
nstructjs.register(ToolMacro as unknown as StructableClass);
