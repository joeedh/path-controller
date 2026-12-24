import type { Curve1DProperty } from "../../curve/curve1d_toolprop";
import type { BoolProperty } from "./bool";
import type { EnumProperty, FlagProperty } from "./enum";
import type { ListProperty } from "./list";
import type { Mat4Property } from "./matrix";
import type { FloatProperty, IntProperty } from "./number";
import type { ReportProperty, StringProperty } from "./string";
import type { StringSetProperty } from "./string_set";
import type { QuatProperty, Vec2Property, Vec3Property, Vec4Property } from "./vector";

/** The property classes of path.ux itself. A test of `type` narrows it to one of them. */
export type ToolPropertyTypes =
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
  | Curve1DProperty;
