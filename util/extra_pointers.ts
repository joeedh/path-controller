// Pointers other than its own that a pointer-mode modal hears. Internal to simple_events and the
// toolstack's hand-over

/** A pointer handed from one gesture to the next, with its last position in client pixels. */
export interface HandedPointer {
  pointerId: number;
  pointerType: string;
  x: number;
  y: number;
}

/**
 * The optional handlers a pointer-mode handler set (a ToolHandler, for example) gives to hear pointers
 * other than its own. `on_extrapointerdown` returns true to claim the pointer; a claimed
 * pointer's cancel reaches `on_extrapointerup` with the `pointercancel` event.
 */
export interface ExtraPointerHandlers {
  on_extrapointerdown?(e: PointerEvent): boolean;
  on_extrapointermove?(e: PointerEvent): void;
  on_extrapointerup?(e: PointerEvent): void;
}

/** The pointers besides its own that one pointer-mode modal holds. */
export interface ExtraPointers {
  /** The claimed pointers, each captured to the modal's element. */
  ids: Set<number>;
  /** Set by a hand-over, so that the modal's end leaves every pointer captured. */
  keepCapture: boolean;
}

type Listener = ((e: Event) => void) & { settings?: AddEventListenerOptions };

function release(elem: Element, id: number) {
  try {
    if (elem.hasPointerCapture?.(id)) {
      elem.releasePointerCapture(id);
    }
  } catch {
    // the pointer is already gone
  }
}

/**
 * Builds the window listeners, in the capture phase, that route other pointers to `obj`. A
 * press goes to `on_extrapointerdown` before any element hears it; when that returns true the
 * pointer is claimed, captured to `elem`, and the press stops there. A claimed pointer's moves
 * go to `on_extrapointermove`, and its release or cancel to `on_extrapointerup`. `isHead` tells
 * whether the modal is the head of the modal stack, since only the head claims.
 */
export function extraPointerListeners(
  obj: Record<string, unknown>,
  elem: Element,
  ownId: number,
  extra: ExtraPointers,
  isHead: () => boolean
): Record<string, Listener> {
  const call = (name: string, e: Event): unknown => {
    const handler = obj[name];
    return typeof handler === "function" ? (handler as Function).call(obj, e) : undefined;
  };

  const down: Listener = (e) => {
    const id = (e as PointerEvent).pointerId;
    if (id === ownId || extra.ids.has(id) || !isHead()) {
      return;
    }
    if (call("on_extrapointerdown", e) !== true) {
      return;
    }
    extra.ids.add(id);
    e.preventDefault();
    e.stopPropagation();
    try {
      elem.setPointerCapture(id);
    } catch {
      // a pointer already lifted cannot be captured; its release still reaches the window
    }
  };

  const follow =
    (ends: boolean): Listener =>
    (e) => {
      const id = (e as PointerEvent).pointerId;
      if (!extra.ids.has(id)) {
        return;
      }
      e.stopPropagation();
      if (e.cancelable) {
        e.preventDefault();
      }
      if (ends) {
        extra.ids.delete(id);
        release(elem, id);
        call("on_extrapointerup", e);
      } else {
        call("on_extrapointermove", e);
      }
    };

  const listeners: Record<string, Listener> = {
    pointerdown  : down,
    pointermove  : follow(false),
    pointerup    : follow(true),
    pointercancel: follow(true),
  };
  for (const listener of Object.values(listeners)) {
    listener.settings = { passive: false, capture: true };
  }
  return listeners;
}

/** Marks a pointer-mode modal so that its end leaves its pointers captured, for a hand-over. */
export function keepModalPointers(
  state: { extra?: ExtraPointers; pointer?: { elem: Element } } | undefined
): Element | undefined {
  if (state?.extra) {
    state.extra.keepCapture = true;
  }
  return state?.pointer?.elem;
}

/** Releases every claimed pointer, unless a hand-over keeps them. */
export function releaseExtraPointers(elem: Element, extra: ExtraPointers) {
  if (extra.keepCapture) {
    return;
  }
  for (const id of extra.ids) {
    release(elem, id);
  }
  extra.ids.clear();
}

/** Releases `ids` from `elem`, for a hand-over that ends before the next op starts. */
export function releasePointers(elem: Element | undefined, ids: readonly number[]) {
  if (elem) {
    for (const id of ids) {
      release(elem, id);
    }
  }
}

/**
 * Follows `pointers` while no modal holds them: each move updates the pointer's position, and
 * the first release or cancel calls `onLift`. Returns what stops it.
 */
export function watchPointers(pointers: HandedPointer[], onLift: () => void): () => void {
  const byId = new Map(pointers.map((p) => [p.pointerId, p]));
  const move = (e: Event) => {
    const pe = e as PointerEvent;
    const p = byId.get(pe.pointerId);
    if (p) {
      p.x = pe.clientX;
      p.y = pe.clientY;
    }
  };
  const lift = (e: Event) => {
    if (byId.has((e as PointerEvent).pointerId)) {
      onLift();
    }
  };
  const options = { capture: true, passive: true };
  window.addEventListener("pointermove", move, options);
  window.addEventListener("pointerup", lift, options);
  window.addEventListener("pointercancel", lift, options);
  return () => {
    window.removeEventListener("pointermove", move, options);
    window.removeEventListener("pointerup", lift, options);
    window.removeEventListener("pointercancel", lift, options);
  };
}
