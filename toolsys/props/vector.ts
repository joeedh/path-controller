import { Vector2, Vector3, Vector4, Quat } from "../../util/vectormath";
import { PropTypes } from "../toolprop_abstract";
import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import type { JSONAny, Vector2Like, Vector3Like, Vector4Like } from "../../controller";
import { ToolProperty, PropSubTypes, type OptionsOf } from "./base";
import { Access } from "./access";
import type { CategoryClass } from "./category";
import { EnumKeyPair } from "./enum";
import { Numeric, Quaternion, UnitSpec, Vector } from "./numeric";
import { addNumberJSON, loadNumberJSON, takeField } from "./saved_fields";

/** What the vector and quaternion properties do alike with their value. */
abstract class VectorValue<
  T extends Vector2 | Vector3 | Vector4 | Quat,
  TYPE extends number,
  C extends readonly CategoryClass[],
> extends ToolProperty<T, TYPE, C> {
  declare numeric: Numeric;
  declare vector: Vector;

  equals(b: this): boolean {
    return (this.data as Vector4).vectorDistance(b.data as Vector4) < 0.00001;
  }

  /** Keeps the target's vector and writes into it. */
  copyTo(b: this): void {
    super.copyTo(b);
    (b.data as Vector4).load(this.data as Vector4);
  }

  setValue(v?: unknown): void {
    (this.data as Vector4).load(v as Vector4);
    super.setValue(v as T);
  }

  addIcons(icons: Record<number, number>): this {
    this.vector.icons = { ...icons };
    return this;
  }

  addDescriptions(descriptions: Record<number, string>): this {
    this.vector.descriptions = { ...descriptions };
    return this;
  }
}

const VECTOR_CATEGORIES = [Access, Numeric, Vector, UnitSpec] as const;
type VectorOptions<TYPE extends number> = OptionsOf<typeof VECTOR_CATEGORIES, TYPE>;

/** What the scripts of the classes below share. `iconmap` has never held the icons. */
const NUMBER_SCRIPT = `
  range            : array(float) | this.numeric.range;
  expRate          : float | this.numeric.expRate;
  step             : float | this.numeric.step;
  slideSpeed       : float | this.numeric.slideSpeed;
  sliderDisplayExp : float | this.numeric.sliderDisplayExp;
  decimalPlaces    : int | this.numeric.decimalPlaces;
  decimalPlacesSet : bool | this.numeric.explicit.has("decimalPlaces");
  hasUniformSlider : bool | this.numeric.ui.uniformSlider;
  descriptions     : array(EnumKeyPair) | this._saveMap(this.vector.descriptions);
  iconmap          : array(EnumKeyPair) | [];
`;

/** A vector that is not a rotation. */
abstract class NumberVector<
  T extends Vector2 | Vector3 | Vector4,
  TYPE extends number,
> extends VectorValue<T, TYPE, typeof VECTOR_CATEGORIES> {
  static categories = VECTOR_CATEGORIES;

  declare units: UnitSpec;

  setIsColor(): this {
    this.subtype = (this.subtype ?? 0) | PropSubTypes.COLOR;
    return this;
  }

  calcMemSize(): number {
    return super.calcMemSize() + (8 + this.vector.arity) * 8;
  }

  toJSON(): JSONAny {
    return addNumberJSON(this, super.toJSON());
  }

  loadJSON(obj: Record<string, unknown>): this {
    super.loadJSON(obj);
    loadNumberJSON(this, obj);
    return this;
  }

  // needed by the STRUCT scripts
  _saveMap(map: Record<number, string> | undefined): EnumKeyPair[] {
    return EnumKeyPair.saveMap(map);
  }

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT(reader);

    const uniformSlider = takeField(this, "hasUniformSlider") === true;
    const descriptions = takeField(this, "descriptions") as EnumKeyPair[] | undefined;
    takeField(this, "iconmap");

    this.numeric.ui.load({ uniformSlider });
    this.vector.load({ descriptions: EnumKeyPair.loadMap<number, string>(descriptions) });
  }
}

export class Vec2Property extends NumberVector<Vector2, PropTypes["VEC2"]> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Vec2Property {
  ${NUMBER_SCRIPT}
  data : vec2;
}`
  );
  static PROP_TYPE_ID = PropTypes.VEC2;
  static categoryDefaults = { vector: { arity: 2 } };

  constructor(value?: Vector2Like | number[], options?: VectorOptions<PropTypes["VEC2"]>) {
    super(options);
    this.data = new Vector2(value as number[] | undefined);
  }
}

ToolProperty.internalRegister(Vec2Property);

export class Vec3Property extends NumberVector<Vector3, PropTypes["VEC3"]> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Vec3Property {
  ${NUMBER_SCRIPT}
  data : vec3;
}`
  );
  static PROP_TYPE_ID = PropTypes.VEC3;
  static categoryDefaults = { vector: { arity: 3 } };

  constructor(value?: Vector3Like | number[], options?: VectorOptions<PropTypes["VEC3"]>) {
    super(options);
    this.data = new Vector3(value as number[] | undefined);
  }

  isColor(): this {
    return this.setIsColor();
  }
}

ToolProperty.internalRegister(Vec3Property);

export class Vec4Property extends NumberVector<Vector4, PropTypes["VEC4"]> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Vec4Property {
  ${NUMBER_SCRIPT}
  data : vec4;
}`
  );
  static PROP_TYPE_ID = PropTypes.VEC4;
  static categoryDefaults = { vector: { arity: 4 } };

  constructor(value?: Vector4Like | number[], options?: VectorOptions<PropTypes["VEC4"]>) {
    super(options);
    this.data = new Vector4(value as number[] | undefined);
  }

  isColor(): this {
    return this.setIsColor();
  }

  setValue(v?: unknown, w: number = 1.0): void {
    const from = v as number[];
    const [x, y, z = 0, given = w] = from;
    super.setValue(from.length < 4 ? [x, y, z, given] : v);
  }
}

ToolProperty.internalRegister(Vec4Property);

const QUAT_CATEGORIES = [Access, Numeric, Vector, Quaternion] as const;

export class QuatProperty extends VectorValue<Quat, PropTypes["QUAT"], typeof QUAT_CATEGORIES> {
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.QuatProperty {
  data : vec4;
}
`
  );
  static PROP_TYPE_ID = PropTypes.QUAT;
  static categories = QUAT_CATEGORIES;
  static categoryDefaults = { numeric: { step: 0.05 }, vector: { arity: 4 } };

  declare quaternion: Quaternion;

  constructor(
    value?: Vector4Like | Quat | number[],
    options?: OptionsOf<typeof QUAT_CATEGORIES, PropTypes["QUAT"]>
  ) {
    super(options);
    this.data = new Quat(value as number[] | undefined);
  }

  /** Leaves out a range that limits nothing, as it always has. */
  toJSON(): JSONAny {
    const json = super.toJSON();
    const [min, max] = this.numeric.range;
    if (min === -1e17 && max === 1e17) {
      delete json.range;
    }
    return json;
  }
}

ToolProperty.internalRegister(QuatProperty);
