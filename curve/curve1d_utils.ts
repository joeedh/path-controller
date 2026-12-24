import { CurveConstructors } from "./curve1d_base";
import { EnumProperty } from "../toolsys/toolprop";

export function makeGenEnum(): EnumProperty {
  const enumdef: Record<string, string | number> = {};
  const uinames: Record<string, string> = {};
  const icons: Record<string, number> = {};

  for (const cls of CurveConstructors) {
    const def = cls.define();

    let uiname = def.uiname;
    uiname = uiname === undefined ? def.name : uiname;

    enumdef[def.name] = def.typeName;
    uinames[def.name] = uiname;
    icons[def.name] = def.icon !== undefined ? def.icon : -1;
  }

  return new EnumProperty(undefined, { enum: enumdef, uiNames: uinames, icons });
}
