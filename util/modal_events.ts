// The modal layer of simple_events.ts, which re-exports what apps use of it

import * as util from "./util";
import cconst from "../config/config";
import { activityOn, countHandler } from "../toolsys/activity";
import { noteFollowedInputMoved } from "../controller/notify_gen";
import {
  extraPointerListeners,
  releaseExtraPointers,
  type ExtraPointerHandlers,
  type ExtraPointers,
} from "./extra_pointers";
import { copyEvent, pathDebugEvent } from "./event_copy";

declare global {
  // @ts-ignore XXX
  interface Window {
    _findScreen: () => unknown;
    _haveModal: () => boolean;
  }
}

export interface EventHandler {
  (e: Event): void;
  settings?: AddEventListenerOptions;
}

/** The events a handler set can hear, with the type of each. */
interface ModalEventMap {
  keydown: KeyboardEvent;
  keyup: KeyboardEvent;
  keypress: KeyboardEvent;
  mousedown: MouseEvent;
  mouseup: MouseEvent;
  mousemove: MouseEvent;
  mouseover: MouseEvent;
  mouseout: MouseEvent;
  mouseenter: MouseEvent;
  mouseleave: MouseEvent;
  mousewheel: WheelEvent;
  touchstart: TouchEvent;
  touchend: TouchEvent;
  touchcancel: TouchEvent;
  dragstart: DragEvent;
  drag: DragEvent;
  dragend: DragEvent;
  dragexit: DragEvent;
  dragleave: DragEvent;
  dragover: DragEvent;
  dragenter: DragEvent;
  drop: DragEvent;
  pointerdown: PointerEvent;
  pointermove: PointerEvent;
  pointerup: PointerEvent;
  pointercancel: PointerEvent;
  pointerstart: PointerEvent;
  pointerend: PointerEvent;
  pointerleave: PointerEvent;
  pointerexit: PointerEvent;
  pointerenter: PointerEvent;
  pointerover: PointerEvent;
  pointerout: PointerEvent;
}

/** A handler that may take a narrower event than the map names, as a method's parameter may. */
type ModalHandler<E> = { bivarianceHack(e: E): unknown }["bivarianceHack"];

/**
 * The handlers of a modal. An event `k` is spelled `k`, `on` + `k` or `on_` + `k`; in a modal that
 * follows one pointer, the pointer events are heard only as `on_` + `k`.
 */
export type ModalHandlers = {
  [K in keyof ModalEventMap as K | `on${K}` | `on_${K}`]?: ModalHandler<ModalEventMap[K]> | null;
} & ExtraPointerHandlers & {
    /** Hears a cancelled pointer when the set has no handler for that event itself. */
    on_cancel?: ModalHandler<Event>;
    /** Lets a finger that starts on the set scroll the page; the scroll then cancels the modal. */
    letTouchScroll?: boolean;
  };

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

/** The window events of a modal with no pointer of its own. */
const windowEvents = [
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
];

/** The window events of a modal that follows one pointer. */
const pointerModeWindowEvents = ["keydown", "keyup", "keypress", "mousewheel"];

/** The events such a modal hears on the element its pointer is captured to. */
const capturedEvents = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointerstart",
  "pointerend",
  "pointerleave",
  "pointerenter",
  "pointerout",
  "pointerover",
  "pointerexit",
];

/**
 * The mouse event that a set with no handler for a touch event hears in its place. A touchcancel
 * is a cancel, and never a mouseup.
 */
const touchToMouse: Record<string, string> = {
  touchstart: "mousedown",
  touchmove : "mousemove",
  touchend  : "mouseup",
};

// Late-bound class references for screen/modal area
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
  done: boolean;
  /** A cancel that arrived while another modal was the head. */
  pending?: Event;
  /** Set by the pointer's release, after which a lost capture is not a cancel. */
  released: boolean;
  pointerType?: string;
}

/** What the listeners of one modal share. */
interface ModalBinding {
  /** The handler set, read at each event, since a set may replace its handlers while it runs. */
  obj: Record<string, unknown>;
  state: ModalState;
  cancel: CancelState;
  /** The last position heard, in page pixels, which names the area whose context is active. */
  mpos: [number, number];
  autoStopPropagation: boolean;
}

const bindings = new WeakMap<ModalState, ModalBinding>();

/** Returns the name `obj` gives its handler for event `k`, which is `k`, `on` + `k` or `on_` + `k`. */
function handlerName(obj: Record<string, unknown>, k: string): string | undefined {
  return [k, "on" + k, "on_" + k].find((name) => typeof obj[name] === "function");
}

/** Calls `obj[name]` as a method of `obj`. */
function callHandler(obj: Record<string, unknown>, name: string, e: Event) {
  const result: unknown = (obj[name] as Function)(e);
  if (activityOn) {
    countHandler(result);
  }
}

/** Makes the area under the last position the active one of its type. */
function activateArea({ mpos }: ModalBinding): void {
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

/** Listens on the window for `k`, before the page does, until the state is unbound. */
function listen(
  state: ModalState,
  k: string,
  handler: EventHandler,
  settings: AddEventListenerOptions = { passive: false, capture: true }
) {
  handler.settings = settings;
  state.handlers[k] = handler;
  window.addEventListener(k, handler, settings);
}

/** Removes every listener of `state`, and releases what it captured. */
function unbind(state: ModalState) {
  for (const k in state.handlers) {
    const type = k.startsWith("extra:") ? k.slice(6) : k;
    window.removeEventListener(type, state.handlers[k], state.handlers[k].settings);
  }
  state.handlers = {};

  if (!state.pointer) {
    return;
  }
  const { elem } = state.pointer;
  if (state.extra) {
    releaseExtraPointers(elem, state.extra);
  }
  for (const k in state.pointer) {
    if (k !== "elem" && k !== "pointerId") {
      elem.removeEventListener(k, state.pointer[k] as EventListener);
    }
  }
}

/** Runs the set's handler `name` for a window event. With no name the event passes untouched. */
function windowHandler(binding: ModalBinding, name: string | undefined): EventHandler {
  const { obj, mpos } = binding;

  return (e) => {
    if (cconst.DEBUG.domEvents) {
      pathDebugEvent(e);
    }
    if (name === undefined) {
      return;
    }

    if (name.startsWith("mouse")) {
      mpos[0] = (e as MouseEvent).pageX;
      mpos[1] = (e as MouseEvent).pageY;
    } else if (name.startsWith("pointer")) {
      mpos[0] = (e as PointerEvent).x;
      mpos[1] = (e as PointerEvent).y;
    }

    activateArea(binding);
    callHandler(obj, name, e);

    if (binding.autoStopPropagation) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
}

/** Hands touch event `type` to the set's handler for the matching mouse event. */
function touchAsMouseHandler(binding: ModalBinding, type: string): EventHandler {
  const { state, mpos } = binding;
  const letTouchScroll = binding.obj.letTouchScroll === true;
  const mouseType = touchToMouse[type];

  return (e) => {
    if (cconst.DEBUG.domEvents) {
      pathDebugEvent(e);
    }

    if (mouseType in state.handlers) {
      const { touches } = e as TouchEvent;
      const e2 = copyEvent(e);

      e2.was_touch = true;
      e2.type = mouseType;
      e2.button = 0;
      e2.touches = touches;

      if (touches.length > 0) {
        const t = touches[0];

        mpos[0] = e2.pageX = t.pageX;
        mpos[1] = e2.pageY = t.pageY;
        state.last_mpos[0] = e2.x = e2.clientX = t.clientX;
        state.last_mpos[1] = e2.y = e2.clientY = t.clientY;
      } else {
        e2.x = e2.clientX = e2.pageX = e2.screenX = state.last_mpos[0];
        e2.y = e2.clientY = e2.pageY = e2.screenY = state.last_mpos[1];
      }

      activateArea(binding);
      state.handlers[mouseType](e2);
    }

    // a set that lets a finger scroll leaves the browser its touchstart and touchmove; the
    // touchend is still taken, so no click follows a release the set has acted on
    if (binding.autoStopPropagation) {
      if (!(letTouchScroll && type !== "touchend")) {
        e.preventDefault();
      }
      e.stopPropagation();
    }
  };
}

/** Binds the events a modal hears on the window. */
function bindWindow(binding: ModalBinding) {
  const { obj, state } = binding;
  const heard = new Set<string>();

  for (const k of state.keys) {
    const name = handlerName(obj, k);
    if (name === undefined && (k in touchToMouse || k.startsWith("pointer"))) {
      continue;
    }
    if (name !== undefined) {
      heard.add(k);
    }
    listen(state, k, windowHandler(binding, name));
  }

  for (const k in touchToMouse) {
    if (!heard.has(k)) {
      listen(state, k, touchAsMouseHandler(binding, k));
    }
  }
}

/** Runs the set's cancel path for `e`, or ends the modal when it has none. */
function runCancel(binding: ModalBinding, e: Event) {
  const { obj, state, cancel } = binding;
  const onPointerCancel = handlerName(obj, "pointercancel");
  const onTouchCancel = handlerName(obj, "touchcancel");
  const onCancel = typeof obj.on_cancel === "function" ? "on_cancel" : undefined;

  let name: string | undefined;
  if (e.type === "pointercancel") {
    name = onPointerCancel ?? onTouchCancel ?? onCancel;
  } else if (e.type === "touchcancel" && onTouchCancel !== undefined) {
    name = onTouchCancel;
  } else if (onPointerCancel !== undefined) {
    // a touchcancel or a lost capture reaches on_pointercancel as the modal's own pointer
    name = onPointerCancel;
    e = new PointerEvent("pointercancel", {
      pointerId  : state.pointer?.pointerId,
      pointerType: cancel.pointerType ?? (e.type === "touchcancel" ? "touch" : ""),
    });
  } else {
    name = onCancel;
  }

  if (name === undefined) {
    popModalLight(state);
    return;
  }

  activateArea(binding);
  callHandler(obj, name, e);
}

/** Binds the browser's two cancel events, which end the modal when they are its own pointer's. */
function bindCancel({ state, cancel }: ModalBinding) {
  // left to propagate, since other listeners may hold state of their own for the same pointer
  const settings = { passive: true, capture: true };

  listen(
    state,
    "pointercancel",
    (e) => {
      if (!state.pointer || (e as PointerEvent).pointerId === state.pointer.pointerId) {
        requestCancel(state, e);
      }
    },
    settings
  );
  listen(
    state,
    "touchcancel",
    (e) => {
      // a pen's or a mouse's gesture goes on when a palm's touch is cancelled
      if (!state.pointer || (cancel.pointerType ?? "touch") === "touch") {
        requestCancel(state, e);
      }
    },
    settings
  );
}

/** Binds the events of the modal's own pointer, and the window listeners for the other ones. */
function bindPointer(
  { obj, state, cancel, autoStopPropagation }: ModalBinding,
  elem: Element,
  pointerId: number,
  extraPointerIds: readonly number[]
) {
  const pointer: NonNullable<ModalState["pointer"]> = (state.pointer = { elem, pointerId });
  const listenOnElem = (k: string, handler: (e: PointerEvent) => void) => {
    pointer[k] = handler;
    elem.addEventListener(k, handler as EventListener);
  };

  // a lost capture before the release is a cancel; the release's own implicit one is not
  listenOnElem("lostpointercapture", (e) => {
    if (e.pointerId === pointerId && e.composedPath()[0] === elem && !cancel.released) {
      requestCancel(state, e);
    }
  });

  for (const k of capturedEvents) {
    const name = "on_" + k;

    listenOnElem(k, (e) => {
      // another pointer reaches the set only through on_extrapointer*
      if (e.pointerId === pointerId) {
        cancel.pointerType = e.pointerType;
        if (k === "pointerup") {
          cancel.released = true;
        }
        if (obj[name] !== undefined) {
          callHandler(obj, name, e);
        }
      }

      if (autoStopPropagation) {
        e.stopPropagation();
        e.preventDefault();
      }
    });
  }

  const extra: ExtraPointers = (state.extra = { ids: new Set(), keepCapture: false });
  const listeners = extraPointerListeners(
    obj,
    elem,
    pointerId,
    extra,
    () => modalstack[modalstack.length - 1] === state
  );
  for (const [k, listener] of Object.entries(listeners)) {
    state.handlers["extra:" + k] = listener;
    window.addEventListener(k, listener, listener.settings);
  }
  for (const id of extraPointerIds) {
    extra.ids.add(id);
    try {
      elem.setPointerCapture(id);
    } catch {
      // lifted during the hand-over; its release has already ended the gap
    }
  }
}

/** Renames a set's `pointer*` handlers to `mouse*`, for a modal whose pointer cannot be captured. */
function pointerHandlersToMouse(obj: Record<string, unknown>) {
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
}

/**
 * Cancels `state` once. A state below the head of the modal stack keeps the cancel until it
 * becomes the head, so modals are never popped out of order.
 */
function requestCancel(state: ModalState, e: Event): void {
  const binding = bindings.get(state);
  if (binding === undefined || binding.cancel.done || !modalstack.includes(state)) {
    return;
  }

  if (modalstack[modalstack.length - 1] !== state) {
    binding.cancel.pending ??= e;
    return;
  }

  binding.cancel.done = true;
  runCancel(binding, e);
}

/**
 * Pushes a modal that follows one pointer, captured to `elem`. Only that pointer reaches the
 * handler set's `on_pointer*`. Another pointer's press goes first to `on_extrapointerdown`, which
 * claims it by returning true; `extraPointerIds` are pointers claimed already, by a hand-over.
 */
export function pushPointerModal<T extends ModalHandlers>(
  obj: T & ThisType<T>,
  elem?: Element,
  pointerId?: number,
  autoStopPropagation = true,
  pointerType?: string,
  extraPointerIds?: readonly number[]
): ModalState {
  return pushModalLight<T>(
    obj,
    autoStopPropagation,
    elem,
    pointerId,
    pointerType,
    extraPointerIds
  );
}

/**
 * Pushes a modal that hears `handlers` before anything else in the page. When `elem` cannot
 * capture the pointer `pointerId`, the modal listens on the window instead.
 */
export function pushModalLight<T extends ModalHandlers>(
  handlers: T & ThisType<T>,
  autoStopPropagation: boolean = true,
  elem?: Element,
  pointerId?: number,
  pointerType?: string,
  extraPointerIds: readonly number[] = []
): ModalState {
  const obj = handlers as Record<string, unknown>;
  const state: ModalState = {
    keys     : new Set(pointerId === undefined ? windowEvents : pointerModeWindowEvents),
    handlers : {},
    last_mpos: [0, 0],
  };
  const mpos = findScreen()?.mpos as number[] | undefined;
  const binding: ModalBinding = {
    obj,
    state,
    mpos: [mpos?.[0] ?? 0, mpos?.[1] ?? 0],
    autoStopPropagation,
    cancel: { done: false, released: false, pointerType },
  };
  bindings.set(state, binding);

  bindWindow(binding);
  bindCancel(binding);

  if (pointerId !== undefined && elem) {
    bindPointer(binding, elem, pointerId, extraPointerIds);

    try {
      elem.setPointerCapture(pointerId);
    } catch (error) {
      util.print_stack(error as Error);
      unbind(state);
      pointerHandlersToMouse(obj);
      return pushModalLight(handlers, autoStopPropagation);
    }
  }

  modalstack.push(state);
  ContextAreaClass!.lock();

  if (cconst.DEBUG.modalEvents) {
    console.warn("pushModalLight", state.pointer ? "(pointer events)" : "");
  }

  return state;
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

  // off the stack first, so that the capture lost below is not taken for a cancel
  modalstack.remove(state);

  // a hand-over leaves the pointers captured for the op it starts next
  if (state.pointer && !state.extra?.keepCapture) {
    try {
      state.pointer.elem.releasePointerCapture(state.pointer.pointerId);
    } catch (error) {
      util.print_stack(error as Error);
    }
  }
  unbind(state);

  ContextAreaClass!.unlock();
  if (modalstack.length === 0) {
    // tool buttons skip their canRun checks while a modal runs; this asks the moved ones again
    noteFollowedInputMoved();
  }

  if (cconst.DEBUG.modalEvents) {
    console.warn("popModalLight", modalstack, state.pointer ? "(pointer events)" : "");
  }

  // the new head hears the cancel it was kept from while it sat lower
  const head = modalstack[modalstack.length - 1];
  const pending = head && bindings.get(head)?.cancel.pending;
  if (pending) {
    requestCancel(head, pending);
  }
}

export function haveModal(): boolean {
  return modalstack.length > 0;
}

window._haveModal = haveModal; //for debugging console
