import type { Curve1DProperty } from "../../curve/curve1d_toolprop";
import type { ArrayBufferProperty, FloatArrayProperty } from "./array";
import type { ToolPropertyBase } from "./base";
import type { BoolProperty } from "./bool";
import type { EnumProperty, FlagProperty } from "./enum";
import type { ListProperty } from "./list";
import type { Mat4Property } from "./matrix";
import type { FloatProperty, IntProperty } from "./number";
import type { ReportProperty, StringProperty } from "./string";
import type { StringSetProperty } from "./string_set";
import type { QuatProperty, Vec2Property, Vec3Property, Vec4Property } from "./vector";
import { isBuiltinType } from "./type_ids";

/**
 * Any property of a class that path.ux has. A test of `type` narrows it to one of them. An app can
 * have classes of its own, so a property that may be one of those is a `ToolPropertyBase`.
 */
export type ToolProperty =
  | StringProperty
  | IntProperty
  | FloatProperty
  | BoolProperty
  | EnumProperty
  | FlagProperty
  | Vec2Property
  | Vec3Property
  | Vec4Property
  | QuatProperty
  | Mat4Property
  | ListProperty
  | StringSetProperty
  | ReportProperty
  | Curve1DProperty
  | FloatArrayProperty
  | ArrayBufferProperty;

/** Whether `prop` is of a class that path.ux has, or of a subclass that keeps its `type`. */
export const isBuiltin = (prop: ToolPropertyBase): prop is ToolProperty => isBuiltinType(prop.type);
