import * as util from "./util";
import cconst from "../config/config";
import { Vector2 } from "./vectormath";
import { ContextLike } from "../controller";
import { reportIfRefused } from "../toolsys/refusal";
import { logRefusal } from "../toolsys/refusal_default";
import type { ToolRefusedError } from "../toolsys/toolop";
import { activityOn, clearToolRoute, countHandler, setToolRoute } from "../toolsys/activity";
import { noteFollowedInputMoved } from "../controller/notify_gen";
import { extraPointerListeners, releaseExtraPointers, type ExtraPointers } from "./extra_pointers";

declare global {
  // @ts-ignore XXX
  interface Window {
    testSingleMouseUpEvent: (type?: string) => void;
    _findScreen: () => unknown;
    _haveModal: () => boolean;
    _print_evt_debug: boolean;
  }
}

export interface EventHandler {
  (e: Event): void;
  settings?: AddEventListenerOptions;
}

export interface ModalState {
  keys: Set<string>;
  handlers: Record<string, EventHandler>;
  last_mpos: number[];
  pointer?: {
    elem: Element;
    pointerId: number;
    [key: string]: unknown;
  };
  /** The other pointers a pointer-mode modal claimed (see `on_extrapointerdown`). */
  extra?: ExtraPointers;
}

export const modalstack: ModalState[] = [];
const singleMouseCBs: Record<string, Set<(e: Event) => void>> = {};

function consolelog(..._args: unknown[]): void {
  //  onsole.log(...arguments)
}

interface SingletonMouseEventsResult {
  singleMouseEvent(cb: (e: Event) => void, type: string): void;
}

function singletonMouseEventsInit(): SingletonMouseEventsResult | undefined {
  if (typeof document === "undefined") {
    // inside a worker?
    return;
  }

  const keys = ["mousedown", "mouseup", "mousemove", "cancel"];
  for (const k of keys) {
    singleMouseCBs[k] = new Set();
  }

  let ddd = -1.0;
  window.testSingleMouseUpEvent = (type = "mousedown") => {
    const id = ddd++;
    singleMouseEvent(() => {
      console.log("mouse event", id);
    }, type);
  };

  const _mpos = new Vector2(undefined as unknown as number[]);

  function doSingleCbs(e: Event, type: string): void {
    const list = singleMouseCBs[type];
    singleMouseCBs[type] = new Set();

    const ev = e as unknown as Record<string, unknown>;

    if (ev.type !== "touchend" && ev.type !== "touchcancel") {
      const touches = ev.touches as TouchList | undefined;
      _mpos[0] = (touches && touches.length > 0 ? touches[0].pageX : (ev.x as number)) as number;
      _mpos[1] = (touches && touches.length > 0 ? touches[0].pageY : (ev.y as number)) as number;
    }

    const touches = ev.touches as TouchList | undefined;
    if (touches) {
      const ev2 = copyEvent(e) as Record<string, unknown>;

      ev2.type = type;
      if (touches.length > 0) {
        ev2.x = ev2.pageX = touches[0].pageX;
        ev2.y = ev2.pageY = touches[0].pageY;
      } else {
        ev2.x = _mpos[0];
        ev2.y = _mpos[1];
      }

      e = ev2 as unknown as Event;
    }

    for (const cb of list) {
      try {
        cb(e);
      } catch (error) {
        util.print_stack(error as Error);
        console.warn("Error in event callback");
      }
    }
  }

  window.addEventListener(
    "mouseup",
    (e) => {
      doSingleCbs(e, "mouseup");
    },
    { capture: true }
  );
  window.addEventListener(
    "touchcancel",
    (e) => {
      doSingleCbs(e, "cancel");
    },
    { capture: true }
  );
  window.addEventListener(
    "pointercancel",
    (e) => {
      doSingleCbs(e, "cancel");
    },
    { capture: true }
  );
  document.addEventListener(
    "touchend",
    (e) => {
      doSingleCbs(e, "mouseup");
    },
    { capture: true }
  );

  document.addEventListener(
    "mousedown",
    (e) => {
      doSingleCbs(e, "mousedown");
    },
    { capture: true }
  );
  document.addEventListener(
    "touchstart",
    (e) => {
      doSingleCbs(e, "mousedown");
    },
    { capture: true }
  );

  document.addEventListener(
    "mousemove",
    (e) => {
      doSingleCbs(e, "mousemove");
    },
    { capture: true }
  );
  document.addEventListener(
    "touchmove",
    (e) => {
      doSingleCbs(e, "mousemove");
    },
    { capture: true }
  );

  return {
    singleMouseEvent(cb: (e: Event) => void, type: string): void {
      if (!(type in singleMouseCBs)) {
        throw new Error("not a mouse event");
      }

      singleMouseCBs[type].add(cb);
    },
  };
}

const singletonMouseEventsResult = singletonMouseEventsInit();

/**
 * Adds a mouse event callback that is called once. `type` is `mousedown`, `mouseup`,
 * `mousemove` or `cancel`; a cancelled touch or pointer is a `cancel`, never a `mouseup`.
 */
export function singleMouseEvent(cb: (e: Event) => void, type: string): void {
  return singletonMouseEventsResult!.singleMouseEvent(cb, type);
}

/*tests if either the left mouse button is down,
 * or a touch event has happened and e.touches.length == 1*/
export function isLeftClick(e: Record<string, unknown>): boolean {
  if ((e as Record<string, unknown>).touches !== undefined) {
    return ((e as Record<string, unknown>).touches as TouchList).length === 1;
  }

  return (e as Record<string, unknown>).button === 0;
}

export class DoubleClickHandler {
  down: number;
  last: number;
  up: number;
  dblEvent: any | undefined;
  mdown: boolean;
  start_mpos: InstanceType<typeof Vector2>;

  _on_mouseup: (e: Event) => void;
  _on_mousemove: (e: Event) => void;

  constructor() {
    this.down = 0;
    this.last = 0;
    this.up = 0;
    this.dblEvent = undefined;
    this.mdown = false;

    this.start_mpos = new Vector2(undefined as unknown as number[]);

    this._on_mouseup = this._on_mouseup_impl.bind(this);
    this._on_mousemove = this._on_mousemove_impl.bind(this);
  }

  _on_mouseup_impl(_e: Event): void {
    //console.log("mup", e);
    this.mdown = false;
  }

  _on_mousemove_impl(e: Event): void {
    const ev = e as unknown as Record<string, unknown>;
    const mpos = new Vector2(undefined as unknown as number[]);
    mpos[0] = ev.x as number;
    mpos[1] = ev.y as number;

    const dist = mpos.vectorDistance!(this.start_mpos) * devicePixelRatio;

    if (dist > 11) {
      //console.log("cancel", dist);
      this.mdown = false;
    }

    if (this.mdown) {
      singleMouseEvent(this._on_mousemove, "mousemove");
    }

    this.update();
  }

  mousedown(e: MouseEvent): void {
    //console.log("mdown", e.x, e.y);

    if (!this.last) {
      this.last = 0;
    }
    if (!this.down) {
      this.down = 0;
    }
    if (!this.up) {
      this.up = 0;
    }

    if (isMouseDown(e)) {
      this.mdown = true;

      const cpy = Object.assign({}, e) as any;

      this.start_mpos[0] = e.x as number;
      this.start_mpos[1] = e.y as number;

      singleMouseEvent(this._on_mousemove, "mousemove");

      if (
        (e.type as string).search("touch") >= 0 &&
        e instanceof TouchEvent &&
        (e.touches as TouchList).length > 0
      ) {
        cpy.x = cpy.pageX = (e.touches as TouchList)[0].pageX;
        cpy.y = cpy.pageY = (e.touches as TouchList)[1].pageY;
      } else {
        cpy.x = cpy.pageX = e.x;
        cpy.y = cpy.pageY = e.y;
      }

      //stupid real MouseEvent class zeros .x/.y
      //continue using hackish copyEvent for now...

      this.dblEvent = copyEvent(e as unknown as Event);
      this.dblEvent.type = "dblclick";

      this.last = this.down;
      this.down = util.time_ms();

      if (this.down - this.last < cconst.doubleClickTime) {
        this.mdown = false;
        this.ondblclick(this.dblEvent);

        this.down = this.last = 0.0;
      } else {
        singleMouseEvent(this._on_mouseup, "mouseup");
        // a cancelled touch never releases, and would otherwise fire the hold below
        singleMouseEvent(this._on_mouseup, "cancel");
      }
    } else {
      this.mdown = false;
    }
  }

  //you may override this
  ondblclick(_e: Record<string, unknown>): void {}

  update(): void {
    if (modalstack.length > 0) {
      //cancel double click requests
      this.mdown = false;
    }

    if (this.mdown && util.time_ms() - this.down > cconst.doubleClickHoldTime) {
      this.mdown = false;
      this.ondblclick(this.dblEvent!);
    }
  }

  abort(): void {
    this.last = this.down = 0;
  }
}

export function isMouseDown(e: MouseEvent | PointerEvent | TouchEvent): boolean {
  return eventWasMouseDown(e);
}

export function pathDebugEvent(event: Event, extra?: unknown): void {
  const e = { ...event } as any;

  e.__prevdef = e.preventDefault;
  e.__stopprop = e.stopPropagation;

  e.preventDefault = function (this: Record<string, unknown>) {
    console.warn("preventDefault", extra);
    return (this.__prevdef as Function).call(this);
  };

  e.stopPropagation = function (this: Record<string, unknown>) {
    console.warn("stopPropagation", extra);
    return (this.__stopprop as Function).call(this);
  };
}

export function eventWasMouseDown(
  e: PointerEvent | MouseEvent | TouchEvent,
  button: number = 0
): boolean {
  if (e instanceof MouseEvent && !(e instanceof PointerEvent)) {
    return e.buttons === 1 << button;
  }
  if (e instanceof TouchEvent) {
    return e.touches && e.touches.length > 0;
  }

  let mdown = false;
  switch (e.pointerType) {
    case "touch":
      mdown =
        (e as unknown as Record<string, unknown>).persistentDeviceId === 0 &&
        !!(e.buttons & (1 << button));
      break;
    case "pen":
      mdown = !!(e.buttons & (1 << button));
      break;
    case "mouse":
      mdown = e.buttons === 1 << button;
      break;
  }
  return mdown;
}

/** Returns true if event came from a touchscreen or pen device */
export function eventWasTouch(e: MouseEvent): boolean {
  const ev = e as any;
  let ret: unknown = (ev.sourceCapabilities as any)?.firesTouchEvents;
  ret = ret || ev.was_touch;
  ret = ret || e instanceof TouchEvent;
  ret = ret || ev.touches !== undefined;

  if (e instanceof PointerEvent) {
    ret = ret || e.pointerType === "pen" || e.pointerType === "touch";
  }

  return !!ret;
}

export function copyEvent(e: Event): any {
  const ret: Record<string | symbol, unknown> = {};
  let keys: (string | symbol)[] = [];

  for (const k in e) {
    keys.push(k);
  }

  keys = keys.concat(Object.getOwnPropertySymbols(e));
  keys = keys.concat(Object.getOwnPropertyNames(e));

  for (const k of keys) {
    let v: unknown;

    try {
      v = e[k as keyof typeof e];
    } catch (error) {
      console.warn("read error for event key", k);
      continue;
    }

    if (typeof v == "function") {
      ret[k] = (v as Function).bind(e);
    } else {
      ret[k] = v;
    }
  }

  ret.original = e;

  return ret as Record<string, unknown>;
}

/* Late-bound class references for screen/modal area */
let Screen: (new (...args: unknown[]) => HTMLElement) | undefined;

export function _setScreenClass(cls: any): void {
  Screen = cls;
}

function findScreen(): Record<string, unknown> | undefined {
  const rec = (n: Node): Record<string, unknown> | undefined => {
    for (let i = 0; i < n.childNodes.length; i++) {
      const n2 = n.childNodes[i];
      if (n2 && typeof n2 === "object" && Screen && n2 instanceof Screen) {
        return n2 as unknown as Record<string, unknown>;
      }
    }

    for (let i = 0; i < n.childNodes.length; i++) {
      const n2 = n.childNodes[i];
      const ret = rec(n2);
      if (ret) {
        return ret;
      }
    }

    return undefined;
  };

  return rec(document.body);
}

window._findScreen = findScreen;

let ContextAreaClass: { lock(): void; unlock(): void } | undefined;

export function _setModalAreaClass(cls: { lock(): void; unlock(): void }): void {
  ContextAreaClass = cls;
}

/** How one modal state hears a cancelled pointer. */
interface CancelState {
  /** Ends the modal through its handler set's cancel path. */
  run(e: Event): void;
  done: boolean;
  /** A cancel that arrived while another modal was the head. */
  pending?: Event;
  /** Set by the pointer's release, after which a lost capture is not a cancel. */
  released: boolean;
  pointerType?: string;
}

const cancelStates = new WeakMap<ModalState, CancelState>();

/** Returns `obj`'s handler for event `k`, spelled `k`, `on` + `k` or `on_` + `k`. */
function findHandler(obj: Record<string, unknown>, k: string): Function | undefined {
  for (const key of [k, "on" + k, "on_" + k]) {
    if (typeof obj[key] === "function") {
      return obj[key] as Function;
    }
  }
  return undefined;
}

/**
 * Cancels `state` once. A state below the head of the modal stack keeps the cancel until it
 * becomes the head, so modals are never popped out of order.
 */
function requestCancel(state: ModalState, e: Event): void {
  const cancel = cancelStates.get(state);
  if (cancel === undefined || cancel.done || !modalstack.includes(state)) {
    return;
  }

  if (modalstack[modalstack.length - 1] !== state) {
    cancel.pending ??= e;
    return;
  }

  cancel.done = true;
  cancel.run(e);
}

/**
 * Pushes a modal that follows one pointer, captured to `elem`. Only that pointer reaches the
 * handler set's `on_pointer*`. Another pointer's press goes first to `on_extrapointerdown`, which
 * claims it by returning true; `extraPointerIds` are pointers claimed already, by a hand-over.
 */
export function pushPointerModal(
  obj: Record<string, unknown>,
  elem?: Element,
  pointerId?: number,
  autoStopPropagation = true,
  pointerType?: string,
  extraPointerIds?: readonly number[]
): ModalState {
  return pushModalLight(obj, autoStopPropagation, elem, pointerId, pointerType, extraPointerIds);
}

/**
 * Pushes a modal that hears `obj`'s handlers before anything else in the page. A set with
 * `letTouchScroll: true` lets a finger that starts on it scroll the page; the scroll then cancels it.
 */
export function pushModalLight(
  obj: Record<string, unknown>,
  autoStopPropagation: boolean = true,
  elem?: Element,
  pointerId?: number,
  pointerType?: string,
  extraPointerIds?: readonly number[]
): ModalState {
  let keys: Set<string>;

  if (pointerId === undefined) {
    keys = new Set([
      "keydown",
      "keyup",
      "mousedown",
      "mouseup",
      "touchstart",
      "touchend",
      "mousewheel",
      "mousemove",
      "mouseover",
      "mouseout",
      "mouseenter",
      "mouseleave",
      "dragstart",
      "drag",
      "dragend",
      "dragexit",
      "dragleave",
      "dragover",
      "dragenter",
      "drop",
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointerstart",
      "pointerend",
      "pointerleave",
      "pointerexit",
      "pointerenter",
      "pointerover",
    ]);
  } else {
    keys = new Set(["keydown", "keyup", "keypress", "mousewheel"]);
  }

  const ret: ModalState = {
    keys,
    handlers : {},
    last_mpos: [0, 0],
  };

  // a touchcancel is a cancel, bound below, and never a mouseup
  const touchmap: Record<string, string> = {
    touchstart: "mousedown",
    touchmove : "mousemove",
    touchend  : "mouseup",
  };

  const mpos = [0, 0];
  const letTouchScroll = obj.letTouchScroll === true;

  const screen = findScreen();
  if (screen) {
    mpos[0] = (screen.mpos as number[])[0];
    mpos[1] = (screen.mpos as number[])[1];
  }

  function handleAreaContext(): void {
    const screen = findScreen();
    if (screen) {
      const sarea = (screen.findScreenArea as Function)(mpos[0], mpos[1]) as
        Record<string, unknown> | undefined;
      if (sarea?.area) {
        const area = sarea.area as Record<string, Function>;
        area.push_ctx_active();
        area.pop_ctx_active();
      }
    }
  }

  function make_default_touchhandler(type: string, _state: ModalState): EventHandler {
    return function (e: Event): void {
      if (cconst.DEBUG.domEvents) {
        pathDebugEvent(e);
      }

      if (touchmap[type] in ret.handlers) {
        const type2 = touchmap[type];

        const e2 = copyEvent(e);

        e2.was_touch = true;
        e2.type = type2;
        e2.button = 0;
        e2.touches = (e as TouchEvent).touches;

        if ((e as TouchEvent).touches.length > 0) {
          const t = (e as TouchEvent).touches[0];

          mpos[0] = t.pageX;
          mpos[1] = t.pageY;

          e2.pageX = e2.x = t.pageX;
          e2.pageY = e2.y = t.pageY;
          e2.clientX = t.clientX;
          e2.clientY = t.clientY;
          e2.x = t.clientX;
          e2.y = t.clientY;

          ret.last_mpos[0] = e2.x as number;
          ret.last_mpos[1] = e2.y as number;
        } else {
          e2.x = e2.clientX = e2.pageX = e2.screenX = ret.last_mpos[0];
          e2.y = e2.clientY = e2.pageY = e2.screenY = ret.last_mpos[1];
        }

        e2.was_touch = true;

        handleAreaContext();
        //console.log(e2.x, e2.y);
        ret.handlers[type2](e2 as unknown as Event);
      }

      // a set that lets a finger scroll leaves the browser its touchstart and touchmove; the
      // touchend is still taken, so no click follows a release the set has acted on
      if (autoStopPropagation) {
        if (!(letTouchScroll && type !== "touchend")) {
          e.preventDefault();
        }
        e.stopPropagation();
      }
    };
  }

  function make_handler(_type: string, key: string | undefined): EventHandler {
    return function (e: Event): void {
      if (cconst.DEBUG.domEvents) {
        pathDebugEvent(e);
      }

      if (typeof key !== "string") {
        //console.warn("key was undefined", key, type);
        return;
      }

      if (key.startsWith("mouse")) {
        mpos[0] = (e as MouseEvent).pageX;
        mpos[1] = (e as MouseEvent).pageY;
      } else if (key.startsWith("pointer")) {
        mpos[0] = (e as PointerEvent).x;
        mpos[1] = (e as PointerEvent).y;
      }

      handleAreaContext();

      if (key !== undefined) {
        const result: unknown = (obj[key] as Function)(e);
        if (activityOn) {
          countHandler(result);
        }
      }

      if (autoStopPropagation) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
  }

  const found: Record<string, number> = {};

  for (const k of keys) {
    let key: string | undefined;

    if (obj[k]) key = k;
    else if (obj["on" + k]) key = "on" + k;
    else if (obj["on_" + k]) key = "on_" + k;
    else if (k in touchmap)
      continue; //default touch event handlers will be done seperately
    else key = undefined; //make handler that still blocks events

    //check we don't override other mouse pointer event handlers
    if (key === undefined && k.search("pointer") === 0) {
      continue;
    }

    if (key !== undefined) {
      found[k] = 1;
    }

    const handler: EventHandler = make_handler(k, key);
    ret.handlers[k] = handler;

    const settings: AddEventListenerOptions = (handler.settings = {
      passive: false,
      capture: true,
    });
    window.addEventListener(k, handler, settings);
  }

  for (const k in touchmap) {
    if (!(k in found)) {
      //console.log("making touch handler for", '"' + k + '"', ret.handlers[k]);

      ret.handlers[k] = make_default_touchhandler(k, ret);

      const settings: AddEventListenerOptions = (ret.handlers[k].settings = {
        passive: false,
        capture: true,
      });
      window.addEventListener(k, ret.handlers[k], settings);
    }
  }

  const cancel: CancelState = {
    done    : false,
    released: false,
    pointerType,
    run(e: Event): void {
      const onPointerCancel = findHandler(obj, "pointercancel");
      const onTouchCancel = findHandler(obj, "touchcancel");
      const onCancel =
        typeof obj.on_cancel === "function" ? (obj.on_cancel as Function) : undefined;

      let handler: Function | undefined;
      if (e.type === "pointercancel") {
        handler = onPointerCancel ?? onTouchCancel ?? onCancel;
      } else if (e.type === "touchcancel" && onTouchCancel !== undefined) {
        handler = onTouchCancel;
      } else if (onPointerCancel !== undefined) {
        // a touchcancel or a lost capture reaches on_pointercancel as the modal's own pointer
        handler = onPointerCancel;
        e = new PointerEvent("pointercancel", {
          pointerId  : ret.pointer?.pointerId,
          pointerType: cancel.pointerType ?? (e.type === "touchcancel" ? "touch" : ""),
        });
      } else {
        handler = onCancel;
      }

      if (handler === undefined) {
        popModalLight(ret);
        return;
      }

      handleAreaContext();
      const result: unknown = handler.call(obj, e);
      if (activityOn) {
        countHandler(result);
      }
    },
  };
  cancelStates.set(ret, cancel);

  // left to propagate, since other listeners may hold state of their own for the same pointer
  for (const k of ["pointercancel", "touchcancel"]) {
    const handler: EventHandler = (e: Event) => {
      if (k === "pointercancel" && ret.pointer) {
        if ((e as PointerEvent).pointerId !== ret.pointer.pointerId) {
          return;
        }
      } else if (k === "touchcancel" && ret.pointer && cancel.pointerType !== undefined) {
        if (cancel.pointerType !== "touch") {
          return;
        }
      }
      requestCancel(ret, e);
    };
    handler.settings = { passive: true, capture: true };
    ret.handlers[k] = handler;
    window.addEventListener(k, handler, handler.settings);
  }

  if (pointerId !== undefined && elem) {
    ret.pointer = {
      elem,
      pointerId,
    };

    // a lost capture before the release is a cancel; the release's own implicit one is not
    ret.pointer.lostpointercapture = (e: Event) => {
      const pe = e as PointerEvent;
      if (pe.pointerId === pointerId && e.composedPath()[0] === elem && !cancel.released) {
        requestCancel(ret, e);
      }
    };

    function make_pointer(k: string): void {
      const k2 = "on_" + k;

      ret.pointer![k] = function (e: Event): void {
        const own = (e as PointerEvent).pointerId === pointerId;
        if (own) {
          cancel.pointerType = (e as PointerEvent).pointerType;
          if (k === "pointerup") {
            cancel.released = true;
          }
        }

        // another pointer reaches the set only through on_extrapointer*
        if (own && obj[k2] !== undefined) {
          const result: unknown = (obj[k2] as Function)(e);
          if (activityOn) {
            countHandler(result);
          }
        }

        if (autoStopPropagation) {
          e.stopPropagation();
          e.preventDefault();
        }
      };
    }

    make_pointer("pointerdown");
    make_pointer("pointermove");
    make_pointer("pointerup");
    make_pointer("pointerstart");
    make_pointer("pointerend");
    make_pointer("pointerleave");
    make_pointer("pointerenter");
    make_pointer("pointerout");
    make_pointer("pointerover");
    make_pointer("pointerexit");

    for (const k in ret.pointer) {
      if (k !== "elem" && k !== "pointerId") {
        elem.addEventListener(k, ret.pointer[k] as EventListener);
      }
    }

    const extra: ExtraPointers = (ret.extra = { ids: new Set(), keepCapture: false });
    const extraListeners = extraPointerListeners(
      obj,
      elem,
      pointerId,
      extra,
      () => modalstack[modalstack.length - 1] === ret
    );
    for (const [k, listener] of Object.entries(extraListeners)) {
      ret.handlers["extra:" + k] = listener;
      window.addEventListener(k, listener, listener.settings);
    }
    for (const id of extraPointerIds ?? []) {
      extra.ids.add(id);
      try {
        elem.setPointerCapture(id);
      } catch {
        // lifted during the hand-over; its release has already ended the gap
      }
    }

    try {
      elem.setPointerCapture(pointerId);
    } catch (error) {
      util.print_stack(error as Error);

      consolelog("attempting fallback");

      // the pointers a hand-over claimed would stay captured once the pointer state is gone
      if (ret.extra) {
        ret.extra.keepCapture = false;
        releaseExtraPointers(elem, ret.extra);
      }

      for (const k in ret.pointer) {
        if (k !== "elem" && k !== "pointerId") {
          elem.removeEventListener(k, ret.pointer[k] as EventListener);
        }
      }

      delete ret.pointer;

      modalstack.push(ret);
      popModalLight(ret);

      for (const k in obj) {
        if (k === "pointercancel" || k === "pointerend" || k === "pointerstart") {
          continue;
        }

        if (k.startsWith("pointer")) {
          const k2 = k.replace(/pointer/, "mouse");
          if (k2 in obj) {
            console.warn("warning, existing mouse handler", k2);
            continue;
          }

          const v = obj[k];
          obj[k] = undefined;

          obj[k2] = v;
        }
      }

      return pushModalLight(obj, autoStopPropagation);
    }
  }

  modalstack.push(ret);
  ContextAreaClass!.lock();

  if (cconst.DEBUG.modalEvents) {
    console.warn("pushModalLight", ret.pointer ? "(pointer events)" : "");
  }

  return ret;
}

export function popModalLight(state: ModalState | undefined): void {
  if (state === undefined) {
    console.warn("Bad call to popModalLight: state was undefined");
    return;
  }

  if (state !== modalstack[modalstack.length - 1]) {
    if (!modalstack.includes(state)) {
      console.warn("Error in popModalLight; modal handler not found");
      return;
    } else {
      console.warn("Error in popModalLight; called in wrong order");
    }
  }

  for (const k in state.handlers) {
    const type = k.startsWith("extra:") ? k.slice(6) : k;
    window.removeEventListener(type, state.handlers[k], state.handlers[k].settings);
  }

  state.handlers = {};
  (modalstack as unknown as { remove(item: ModalState): void }).remove(state);
  ContextAreaClass!.unlock();
  if (modalstack.length === 0) {
    // tool buttons skip their canRun checks while a modal runs; this asks the moved ones again
    noteFollowedInputMoved();
  }

  if (cconst.DEBUG.modalEvents) {
    console.warn("popModalLight", modalstack, state.pointer ? "(pointer events)" : "");
  }

  if (state.pointer) {
    const elem = state.pointer.elem;

    // a hand-over leaves the pointers captured for the op it starts next
    if (!state.extra?.keepCapture) {
      try {
        elem.releasePointerCapture(state.pointer.pointerId);
      } catch (error) {
        util.print_stack(error as Error);
      }
    }
    if (state.extra) {
      releaseExtraPointers(elem, state.extra);
    }

    for (const k in state.pointer) {
      if (k !== "elem" && k !== "pointerId") {
        elem.removeEventListener(k, state.pointer[k] as EventListener);
      }
    }
  }

  // the new head hears the cancel it was kept from while it sat lower
  const head = modalstack[modalstack.length - 1];
  const pending = head && cancelStates.get(head)?.pending;
  if (pending) {
    requestCancel(head, pending);
  }
}

export function haveModal(): boolean {
  return modalstack.length > 0;
}

window._haveModal = haveModal; //for debugging console

export enum keymap_latin_1 {
  Space = 32,
  Escape = 27,
  Enter = 13,
  // Alias: some call sites spell the Enter/Return key either way.
  // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values
  Return = 13,
  Up = 38,
  Down = 40,
  Left = 37,
  Right = 39,
  Num0 = 96,
  Num1 = 97,
  Num2 = 98,
  Num3 = 99,
  Num4 = 100,
  Num5 = 101,
  Num6 = 102,
  Num7 = 103,
  Num8 = 104,
  Num9 = 105,
  Home = 36,
  End = 35,
  Delete = 46,
  Backspace = 8,
  Insert = 45,
  PageUp = 33,
  PageDown = 34,
  Tab = 9,
  "-" = 189,
  "=" = 187,
  "." = 190,
  "/" = 191,
  "," = 188,
  ";" = 186,
  "'" = 222,
  "[" = 219,
  "]" = 221,
  NumPlus = 107,
  NumMinus = 109,
  Shift = 16,
  Ctrl = 17,
  // Alias: some call sites spell the Ctrl/Control key either way.
  // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values
  Control = 17,
  Alt = 18,
  A = 65,
  B = 66,
  C = 67,
  D = 68,
  E = 69,
  F = 70,
  G = 71,
  H = 72,
  I = 73,
  J = 74,
  K = 75,
  L = 76,
  M = 77,
  N = 78,
  O = 79,
  P = 80,
  Q = 81,
  R = 82,
  S = 83,
  T = 84,
  U = 85,
  V = 86,
  W = 87,
  X = 88,
  Y = 89,
  Z = 90,
  Key0 = 48,
  Key1 = 49,
  Key2 = 50,
  Key3 = 51,
  Key4 = 52,
  Key5 = 53,
  Key6 = 54,
  Key7 = 55,
  Key8 = 56,
  Key9 = 57,
}

const keymap_latin_1_rev: Record<number, string> = {};
for (const k in keymap_latin_1) {
  if (typeof k === "string") {
    keymap_latin_1_rev[keymap_latin_1[k as keyof typeof keymap_latin_1] as number] = k;
  }
}

export const keymap = keymap_latin_1;
export const reverse_keymap = keymap_latin_1_rev;

/* handle() lowercases every modifier before matching, so the uppercase
   spellings are equally valid at the call site. */
export type KeyModifiers = "ctrl" | "shift" | "alt" | "meta" | "CTRL" | "SHIFT" | "ALT" | "META";

/**
 * A hotkey callback. Declared method-style so the parameter is bivariant:
 * an app binds callbacks typed to its own context subclass, and exec()
 * only ever hands one of those back.
 */
export type HotKeyCallback = {
  cb(ctx: ContextLike): void;
}["cb"];

export class HotKey {
  action: string | HotKeyCallback;
  mods: KeyModifiers[];
  key: number;
  uiname: string | undefined;
  /**
   * When true, a refusal of this key's tool only logs a warning to the console, and is not
   * handed to the refusal reporter. For a key that is often pressed with nothing to act on.
   */
  ignoreRefusal = false;

  /**action can be a callback or a toolpath string*/
  constructor(
    key: keyof typeof keymap,
    modifiers: KeyModifiers[],
    action: string | HotKeyCallback,
    uiname?: string
  ) {
    this.action = action;
    this.mods = modifiers;
    this.key = keymap[key];
    this.uiname = uiname;
  }

  exec(ctx: ContextLike): void {
    if (!activityOn) {
      this._exec(ctx);
      return;
    }
    const command = typeof this.action == "string" ? this.action : undefined;
    setToolRoute("hotkey", this.buildString(), command);
    try {
      this._exec(ctx);
    } finally {
      clearToolRoute();
    }
  }

  private _exec(ctx: ContextLike): void {
    if (typeof this.action == "string") {
      // A toolpath naming a tool that isn't registered (its provider is absent or
      // disabled) rejects asynchronously, past KeyMap.handle's try/catch. Log and
      // skip: an unbound hotkey is a no-op, not an unhandled rejection.
      const action = this.action;
      Promise.resolve(ctx.api.execTool(ctx, action)).catch((error) => {
        if (this.ignoreRefusal && error instanceof Error && error.name === "ToolRefusedError") {
          logRefusal(error as ToolRefusedError);
          return;
        }
        if (!reportIfRefused(error, ctx)) {
          console.warn(`hotkey: could not run "${action}"`, error);
        }
      });
    } else {
      this.action(ctx);
    }
  }

  buildString(): string {
    let s = "";

    for (let i = 0; i < this.mods.length; i++) {
      if (i > 0) {
        s += " + ";
      }

      let k = this.mods[i].toLowerCase();
      k = k[0].toUpperCase() + k.slice(1, k.length).toLowerCase();

      s += k;
    }

    if (this.mods.length > 0) {
      s += "+";
    }

    s += reverse_keymap[this.key];

    return s.trim();
  }
}

/** HK lets an app keep its own HotKey subclass as the element type. */
export class KeyMap<
  CTX extends ContextLike = ContextLike,
  HK extends HotKey = HotKey,
> extends Array<HK> {
  pathid: string;

  /**
   *
   * @param hotkeys
   * @param pathid Id of keymap, used when patching hotkeys, when
   *                       that is implemented
   * */
  constructor(hotkeys: HK[] = [], pathid: string = "undefined") {
    super();

    this.pathid = pathid;

    for (const hk of hotkeys) {
      this.add(hk);
    }
  }

  handle(ctx: CTX, e: KeyboardEvent): boolean {
    const mods = new Set<string>();
    if (e.shiftKey) mods.add("shift");
    if (e.altKey) mods.add("alt");
    if (e.ctrlKey) {
      mods.add("ctrl");
    }
    if (e.metaKey) {
      mods.add("meta");
    }

    for (const hk of this) {
      if (e.keyCode !== hk.key) continue;

      // "command" is an older name for meta, and a binding may repeat a modifier
      const wanted = new Set<string>();
      for (const mod of hk.mods) {
        const name = mod.toLowerCase().trim();
        wanted.add(name === "command" ? "meta" : name);
      }

      let ok = wanted.size === mods.size;
      for (const name of wanted) {
        if (!mods.has(name)) {
          ok = false;
        }
      }

      if (ok) {
        try {
          hk.exec(ctx);
        } catch (error) {
          util.print_stack(error as Error);
          console.log("failed to execute a hotkey", keymap[e.keyCode]);
        }
        return true;
      }
    }

    return false;
  }

  add(hk: HK): void {
    this.push(hk);
  }

  push(hk: HK): number {
    return super.push(hk);
  }
}
