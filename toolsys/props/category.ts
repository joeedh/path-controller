import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import { EnumKeyPair } from "./key_pair";

/** How a field is read out of an attribute's text. */
export type FieldType = "bool" | "int" | "float" | "string" | "object";

/** One field of a category. */
export interface Field<T> {
  readonly type: FieldType;
  /** Copied for each instance, so an array or an object here is not shared. */
  readonly default: T;
  /**
   * How a DOM attribute sets the field. `true` reads the attribute of the field's own name.
   * A function reads what it likes, and answers `undefined` when no attribute sets the field.
   * It is given the value the field has without them, for an attribute that sets a part of it.
   */
  readonly attrs?: true | ((dom: Element, from: T) => T | undefined);
}

export type FieldTable = Readonly<Record<string, Field<any>>>;

/** The names of the fields that a set, or a category, declares itself. Methods are not fields. */
export type FieldName<S extends FieldSet> = {
  [K in Exclude<keyof S, keyof Category<any>> & string]: S[K] extends (...args: never[]) => unknown
    ? never
    : K;
}[Exclude<keyof S, keyof Category<any>> & string];
/** Those fields, as plain values. */
export type FieldValues<S extends FieldSet> = { [K in FieldName<S>]: S[K] };
/** The table a class gives as `static fields`: one entry for each field it declares. */
export type FieldsOf<S extends FieldSet> = { readonly [K in FieldName<S>]: Field<S[K]> };

interface FieldSetClass<S extends FieldSet = FieldSet> {
  new (): S;
  readonly fields: FieldTable;
}

/** A category class, as listed in a property class's `static categories`. */
export interface CategoryClass<C extends Category<any> = Category<any>> extends FieldSetClass<C> {
  readonly key: string;
  readonly hints?: FieldSetClass;
  /** The name of the class's struct, or of the nearest parent's that has one. */
  readonly structName?: string;
}

function cloneValue<T>(value: T): T {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice() as T;
  }
  if (value instanceof Set) {
    return new Set(value) as T;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype ? { ...value } : value;
}

function parseAttr(type: FieldType, text: string): unknown {
  switch (type) {
    case "bool":
      return ["", "true", "yes", "1"].includes(text.trim().toLowerCase());
    case "int":
      return parseInt(text);
    case "float":
      return parseFloat(text);
    default:
      return text;
  }
}

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  u: infer I
) => void
  ? I
  : never;

/** The value type that a category class is on. */
export type ValueOf<K extends CategoryClass> = InstanceType<K>["valueType"];
/** An object that holds an instance of a category class under its key. */
export type WithMember<K extends CategoryClass> = { [P in K["key"]]: InstanceType<K> };
/** What every category class in a union takes in `assign`, as options for a constructor. */
export type CategoryOptions<K extends CategoryClass> = UnionToIntersection<
  K extends CategoryClass ? Parameters<InstanceType<K>["assign"]>[0] : never
>;

/** A class's field table, prepared for making many instances. */
interface Layout {
  readonly names: readonly string[];
  readonly defaults: Readonly<Record<string, unknown>>;
  /** The fields whose default is an object, which each instance needs a copy of. */
  readonly objects: readonly string[];
}

const layouts = new WeakMap<object, Layout>();

/** Puts the accessors on a class's prototype the first time it is asked about the class. */
function layoutOf(cls: { prototype: object; fields: FieldTable; hints?: FieldSetClass }): Layout {
  const known = layouts.get(cls);
  if (known) {
    return known;
  }

  const names = Object.keys(cls.fields);
  const defaults: Record<string, unknown> = {};
  for (const name of names) {
    defaults[name] = cls.fields[name].default;
    Object.defineProperty(cls.prototype, name, {
      configurable: true,
      enumerable  : true,
      get(this: FieldSet) {
        return this._values[name];
      },
      set(this: FieldSet, value: unknown) {
        this._values[name] = value;
        this.explicit.add(name);
      },
    });
  }

  const { hints } = cls;
  if (hints) {
    Object.defineProperty(cls.prototype, "ui", {
      configurable: true,
      get(this: Category) {
        return (this._ui ??= new hints());
      },
      // for the reader of a file
      set(this: Category, ui: FieldSet) {
        this._ui = ui;
      },
    });
  }

  const objects = names.filter((name) => typeof defaults[name] === "object");
  const layout = { names, defaults, objects };
  layouts.set(cls, layout);
  return layout;
}

/** Fields that each know whether they were chosen. */
export abstract class FieldSet {
  static readonly fields: FieldTable = {};

  /**
   * The fields that were chosen for this instance, by assigning them. The others hold a default,
   * or a value from `load` or `merge`.
   */
  get explicit(): Set<string> {
    return (this._explicit ??= new Set());
  }

  /** What the field accessors read and write. */
  declare _values: Record<string, unknown>;
  /** The names of the fields. */
  declare _names: readonly string[];
  /** Made when it is first asked for, since few instances have a choice to hold. */
  declare _explicit: Set<string> | undefined;
  /** The fields that a file had, in an instance that nstructjs loaded. */
  declare _loaded: Set<string> | undefined;

  constructor() {
    const { names, defaults, objects } = layoutOf(new.target);
    this._names = names;
    this._values = { ...defaults };
    this._explicit = undefined;
    for (const name of objects) {
      this._values[name] = cloneValue(defaults[name]);
    }
  }

  /**
   * The fields that the attributes of `dom` set. `from` is where an attribute that sets a part of
   * a field gets the rest, usually the category of the property a widget shows.
   */
  static readAttrs<S extends FieldSet>(
    this: FieldSetClass<S>,
    dom: Element,
    from: S = new this()
  ): Partial<FieldValues<S>> {
    const out: Record<string, unknown> = {};

    for (const name in this.fields) {
      const { type, attrs } = this.fields[name];
      if (typeof attrs === "function") {
        const value: unknown = attrs(dom, from._values[name]);
        if (value !== undefined) {
          out[name] = value;
        }
      } else if (attrs && dom.hasAttribute(name)) {
        out[name] = parseAttr(type, dom.getAttribute(name)!);
      }
    }

    return out as Partial<FieldValues<S>>;
  }

  /** Assigns the fields that `values` gives, as choices. Anything else in `values` is left alone. */
  assign(values: Partial<FieldValues<this>>): this {
    const given = values as Record<string, unknown>;
    for (const name of this._names) {
      if (given[name] !== undefined) {
        this._values[name] = cloneValue(given[name]);
        this.explicit.add(name);
      }
    }
    return this;
  }

  /** Sets the fields that `values` has, without making them choices. */
  load(values: Partial<FieldValues<this>>): this {
    const given = values as Record<string, unknown>;
    for (const name of this._names) {
      if (name in given) {
        this._values[name] = cloneValue(given[name]);
      }
    }
    return this;
  }

  /** Takes a copy of `from`'s value for every field that was not chosen here. */
  merge(from: this): void {
    for (const name of this._names) {
      if (!this._explicit?.has(name)) {
        this._values[name] = cloneValue(from._values[name]);
      }
    }
  }

  /** Makes `target` the same as this, choices included. */
  copyTo(target: this): void {
    for (const name of this._names) {
      target._values[name] = cloneValue(this._values[name]);
    }
    target._explicit = this._explicit && new Set(this._explicit);
  }

  /**
   * Loads an instance that nstructjs made, whose fields a property then takes with `takeLoaded`.
   * An override that makes a field out of something else in the file does so in the reader that
   * it hands to `super`.
   */
  loadSTRUCT(reader: StructReader<this>): void {
    reader(this);
    // the reader assigned the fields, and that is not a choice
    this._loaded = this._explicit;
    this._explicit = undefined;
  }

  /** Takes the fields that the file of `saved` had, and keeps its own value for the others. */
  takeLoaded(saved: FieldSet): void {
    for (const name of this._names) {
      const chosen = saved._explicit?.has(name) ?? false;
      if (!chosen && !saved._loaded?.has(name)) {
        continue;
      }
      this._values[name] = saved._values[name];
      if (chosen) {
        this.explicit.add(name);
      } else {
        this._explicit?.delete(name);
      }
    }
  }

  copy(): this {
    const ret = new (this.constructor as FieldSetClass<this>)();
    this.copyTo(ret);
    return ret;
  }
}

/**
 * Some of what a property is: what may be done with it, that it is a number, the unit it is in.
 * A property class lists its categories in `static categories`, and each property owns one
 * instance of each, under the category's `key`.
 *
 * A subclass gives a `key`, declares its fields, and describes them in a table. The fields must
 * be written with `declare`, since a plain one would hide the accessor the table makes:
 *
 * ```ts
 * class Audio extends Category<number> {
 *   static readonly key = "audio";
 *   static readonly fields: FieldsOf<Audio> = {
 *     channel: { type: "int", default: 0 },
 *   };
 *   declare channel: number;
 * }
 * ```
 *
 * `V` is the type of value the category can be on. A category that has presentation hints names
 * their class in `hints`, and its instances hold one as `ui`.
 */
export abstract class Category<V = unknown> extends FieldSet {
  /** The name a property holds its instance under. */
  static readonly key: string = "";
  static readonly hints?: FieldSetClass;

  static STRUCT = nstructjs.inlineRegister(this, `toolprop.Category {}`);

  /** Carries `V` for the typechecker. There is no such field. */
  declare readonly valueType: V;

  /** How a widget should show the property, for a category that has something to say on it. */
  declare readonly ui: FieldSet | undefined;
  /** Made when `ui` is first read. */
  declare _ui: FieldSet | undefined;

  merge(from: this): void {
    super.merge(from);
    if (this._ui || from._ui) {
      this.ui!.merge(from.ui!);
    }
  }

  copyTo(target: this): void {
    super.copyTo(target);
    if (this._ui || target._ui) {
      this.ui!.copyTo(target.ui!);
    }
  }

  takeLoaded(saved: Category<any>): void {
    super.takeLoaded(saved);
    if (saved._ui) {
      this.ui?.takeLoaded(saved._ui);
    }
  }

  // needed by the STRUCT scripts of categories that have maps
  _saveMap(map: Record<string, string | number> | undefined): EnumKeyPair[] | undefined {
    return map && EnumKeyPair.saveMap(map);
  }
}
