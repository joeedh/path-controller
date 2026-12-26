export type PropertyLoader = (ctx: any, key: string | number | symbol, data: any) => any;
export type PropertySaver = (ctx: any, key: string | number | symbol, existing: any) => any;
type CtxAny = any;

class ContextLocker {
  private ctx: CtxAny;

  constructor(ctx: CtxAny) {
    this.ctx = ctx;
  }

  /**
   * Serializes the current context into a 'locked' read-only form.
   * Needed for consistent undo/redo.
   **/
  lock(ctx: any, saveProperty?: PropertySaver, loadProperty?: PropertyLoader) {
    if (ctx === undefined) {
      throw new Error("ctx was undefined! in ContextLocker.lock()!");
    }
    const props = {} as any;

    function getAllKeys(obj: any) {
      const keys = new Set<string>();
      while (obj && obj !== Object) {
        for (const k in Object.getOwnPropertyDescriptors(obj)) {
          if (typeof k === "string") {
            keys.add(k);
          }
        }
        for (const k in obj) {
          if (typeof k === "string") {
            keys.add(k);
          }
        }
        obj = Object.getPrototypeOf(obj);
      }
      return keys;
    }
    const keys2 = new Set(getAllKeys(ctx));

    // methods are not state, and assigning __proto__ gives the locked context its class
    function usesSaveProperty(key: string) {
      return (
        typeof saveProperty === "function" &&
        key !== "__proto__" &&
        typeof (ctx as any)[key] !== "function"
      );
    }

    // use forEach to capture key at each iteration
    keys2.forEach((key) => {
      if (typeof key === "string" && (key.endsWith("_save") || key.endsWith("_load"))) {
        return;
      }
      if (typeof key === "symbol") {
        props[key] = (ctx as any)[key];
        return;
      }
      // a locked context that is locked again has hidden keys, which are made anew below
      if (key.startsWith("$$") && key.slice(2) in ctx) {
        return;
      }

      const hasSave = `${key}_save` in ctx;
      const hasLoad = `${key}_load` in ctx;
      const savedKey = (s: string) => "$$" + s;

      function loadProp(key: string, hasLoad: boolean) {
        if (hasLoad) {
          return (ctx as any)[key + "_load"](ctx, props[savedKey(key)]);
        } else if (typeof loadProperty === "function") {
          return loadProperty(ctx, key, props[savedKey(key)]);
        } else {
          return props[savedKey(key)];
        }
      }

      function saveProp(key: string, hasSave: boolean) {
        if (hasSave) {
          return (ctx as any)[key + "_save"](ctx);
        } else if (typeof saveProperty === "function") {
          // forcibly set this to undefined here
          return saveProperty.call(undefined, ctx, key, (ctx as any)[key]);
        } else {
          return (ctx as any)[key];
        }
      }

      if (hasSave || hasLoad || usesSaveProperty(key)) {
        // create a hidden property with the saved prop
        Object.defineProperty(props, savedKey(key), {
          value       : saveProp(key, hasSave),
          enumerable  : false,
          configurable: true,
        });
        // create a property with the getter
        Object.defineProperty(props, key, {
          configurable: true,
          enumerable  : true,
          get(): any {
            return loadProp(key, hasLoad);
          },
          set(value: any) {
            throw new Error(`cannot set property ${key} in locked context`);
          },
        });
      } else {
        props[key] = (ctx as any)[key];
      }
    });

    return props as CtxAny;
  }
}

export function toLockedImpl(this: any) {
  return new ContextLocker(this).lock(this, this.saveProperty, this.loadProperty);
}

export interface ILockableCtx {
  /** use toLockedImpl, e.g. toLocked = toLockedImpl */
  toLocked: () => CtxAny;
  /** Saves each property that has no `_save` or `_load` method of its own. Methods are not passed. */
  saveProperty?: PropertySaver;
  /** Turns what `saveProperty` returned back into a value, on each read of the locked context. */
  loadProperty?: PropertyLoader;
}
