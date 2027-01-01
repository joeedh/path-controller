// Copies of DOM events, for simple_events.ts and its modal layer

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
