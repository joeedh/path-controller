export { PropTypes, PropFlags } from "./toolprop_abstract";
export { isNumber } from "../../core/units";

export type {
  EnumDef,
  FlagsDef,
  IconMap,
  DescriptionMap,
  UINameMap,
  CallbackFn,
  OptionsOf,
  PropertyOptions,
} from "./props/base";
export {
  PropSubTypes,
  setPropTypes,
  customPropertyTypes,
  PropClasses,
  MakeUINameWordMap,
  ToolProperty,
} from "./props/base";

export { Category } from "./props/category";
export type { CategoryClass, FieldsOf } from "./props/category";
export { Access } from "./props/access";
export { Numeric, Integer, Vector, Quaternion, UnitSpec } from "./props/numeric";
export { Text } from "./props/text";
export { Enum, Bitfield, StringSet, stripEnumReverseMapping } from "./props/items";
export type { EnumDefinition, StringSetDefinition } from "./props/items";
export { Elements, Buffer, Curve } from "./props/elements";
export type { ToolPropertyTypes } from "./props/builtin";

export { FloatArrayProperty, ArrayBufferProperty } from "./props/array";
export { StringProperty, ReportProperty } from "./props/string";
export { IntProperty, FloatProperty } from "./props/number";
export { BoolProperty } from "./props/bool";
export { EnumKeyPair, EnumProperty, FlagProperty } from "./props/enum";
export { Vec2Property, Vec3Property, Vec4Property, QuatProperty } from "./props/vector";
export { Mat4Property } from "./props/matrix";
export { ListProperty } from "./props/list";
export { StringSetProperty } from "./props/string_set";
