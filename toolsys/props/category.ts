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

/** The names of a category's own fields. */
export type FieldName<C extends Category<any>> = Exclude<keyof C, keyof Category<any>> & string;
/** The fields of a category, as plain values. */
export type FieldValues<C extends Category<any>> = { [K in FieldName<C>]: C[K] };
/** The table a category class gives as `static fields`: one entry for each field it declares. */
export type FieldsOf<C extends Category<any>> = { readonly [K in FieldName<C>]: Field<C[K]> };

/** A category class, as listed in a property class's `static categories`. */
export interface CategoryClass<C extends Category<any> = Category<any>> {
  new (): C;
  readonly key: string;
  readonly fields: FieldTable;
}

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.slice() as T;
  }
  if (value instanceof Set) {
    return new Set(value) as T;
  }
  if (typeof value === "object" && value !== null) {
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === Object.prototype ? { ...value } : value;
  }
  return value;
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
/** The fields of every category class in a union, as options for a constructor. */
export type CategoryOptions<K extends CategoryClass> = UnionToIntersection<
  K extends CategoryClass ? Partial<FieldValues<InstanceType<K>>> : never
>;

/** The category classes whose prototype already has its accessors. */
const withAccessors = new WeakSet<object>();

function defineAccessors(cls: { prototype: object; fields: FieldTable }): void {
  if (withAccessors.has(cls)) {
    return;
  }
  withAccessors.add(cls);

  for (const name in cls.fields) {
    Object.defineProperty(cls.prototype, name, {
      configurable: true,
      enumerable  : true,
      get(this: Category) {
        return this._values[name];
      },
      set(this: Category, value: unknown) {
        this._values[name] = value;
        this.explicit.add(name);
      },
    });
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
 * `V` is the type of value the category can be on.
 */
export abstract class Category<V = unknown> {
  /** The name a property holds its instance under. */
  static readonly key: string = "";
  static readonly fields: FieldTable = {};

  /** Carries `V` for the typechecker. There is no such field. */
  declare readonly valueType: V;

  /**
   * The fields that were chosen for this instance, by assigning them or by an attribute. The
   * others hold a default, or a value from `load` or `merge`.
   */
  explicit = new Set<string>();

  /** What the field accessors read and write. */
  _values: Record<string, unknown> = {};

  constructor() {
    defineAccessors(new.target);

    const { fields } = this;
    for (const name in fields) {
      this._values[name] = cloneValue(fields[name].default);
    }
  }

  /** The field table of this instance's class. */
  get fields(): FieldTable {
    return (this.constructor as CategoryClass).fields;
  }

  /**
   * The fields that the attributes of `dom` set. `from` is where an attribute that sets a part of
   * a field gets the rest, usually the category of the property a widget shows.
   */
  static readAttrs<C extends Category<any>>(
    this: CategoryClass<C>,
    dom: Element,
    from: C = new this()
  ): Partial<FieldValues<C>> {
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

    return out as Partial<FieldValues<C>>;
  }

  /** Assigns the fields that `values` gives, as choices. Anything else in `values` is left alone. */
  assign(values: Partial<FieldValues<this>>): this {
    const given = values as Record<string, unknown>;
    for (const name in this.fields) {
      if (given[name] !== undefined) {
        this._values[name] = given[name];
        this.explicit.add(name);
      }
    }
    return this;
  }

  /** Sets the fields that `values` has, without making them choices. */
  load(values: Partial<FieldValues<this>>): this {
    const given = values as Record<string, unknown>;
    for (const name in this.fields) {
      if (name in given) {
        this._values[name] = given[name];
      }
    }
    return this;
  }

  /** Takes a copy of `from`'s value for every field that was not chosen here. */
  merge(from: this): void {
    for (const name in this.fields) {
      if (!this.explicit.has(name)) {
        this._values[name] = cloneValue(from._values[name]);
      }
    }
  }

  /** Makes `target` the same as this, choices included. */
  copyTo(target: this): void {
    for (const name in this.fields) {
      target._values[name] = cloneValue(this._values[name]);
    }
    target.explicit = new Set(this.explicit);
  }

  copy(): this {
    const ret = new (this.constructor as CategoryClass<this>)();
    this.copyTo(ret);
    return ret;
  }
}
