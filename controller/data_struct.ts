import { Curve1DProperty } from "../curve/curve1d_toolprop";
import type { Curve1D } from "../curve/curve1d";
import * as toolprop from "../toolsys/toolprop";
import { IntProperty, ToolPropertyBase } from "../toolsys/toolprop";
import type { Vector2Like, Vector3Like, Vector4Like } from "../util/vectormath";
import type { DataAPI } from "./controller";
import type { ContextLike } from "./controller_abstract";
import { DataList, DataPath, DataPathError, DataTypes } from "./controller_base";
import type { ListFuncs, ListIFace } from "./controller_base";

export type DataStructAny<CTX extends ContextLike = ContextLike> = DataStruct<CTX, any>;

export class DataStruct<CTX extends ContextLike = ContextLike, STRUCT = unknown> {
  members: DataPath[];
  name: string;
  pathmap: Record<string, DataPath>;
  flag: number;
  dpath: DataPath | undefined;
  inheritFlag: number;

  constructor(members: DataPath[] | undefined = [], name = "unnamed") {
    this.members = [];
    this.name = name;
    this.pathmap = {};
    this.flag = 0;
    this.dpath = undefined; //owning DataPath

    this.inheritFlag = 0;

    for (const m of members ?? []) {
      this.add(m);
    }
  }

  clear(): this {
    this.pathmap = {};
    this.members = [];

    return this;
  }

  copy(): DataStruct {
    const ret = new DataStruct();

    ret.name = this.name;
    ret.flag = this.flag;
    ret.inheritFlag = this.inheritFlag;

    for (const m of this.members) {
      const m2 = m.copy();

      //don't copy struct or list references, just
      //direct properties

      if (m2.type === DataTypes.PROP) {
        m2.data = (m2.data as ToolPropertyBase).copy();
      }

      ret.add(m2);
    }

    return ret;
  }

  /**
   * Like .struct, but the type of struct is looked up
   * for objects at runtime.  Note that to work correctly each object
   * must create its own struct definition via api.mapStruct
   *
   * @param path
   * @param apiname
   * @param uiname
   * @param default_struct : default struct if one can't be looked up
   * @returns {*}
   */
  dynamicStruct<DS extends DataStruct = DataStruct>(
    path: string,
    apiname: string,
    uiname: string,
    default_struct?: DS,
    validStructs?: DataStruct[] // empty for unlimited
  ): DataStruct {
    const ret = default_struct ? default_struct : (new DataStruct() as DS);

    const dpath: DataPath = new DataPath(path, apiname, ret, DataTypes.DYNAMIC_STRUCT);
    dpath.validStructs = validStructs ?? [];
    ret.inheritFlag |= this.inheritFlag;

    ret.dpath = dpath;

    this.add(dpath);
    return ret;
  }

  struct<DS extends DataStruct = DataStruct<CTX, unknown>>(
    path: string,
    apiname: string,
    uiname: string,
    existing_struct?: DS
  ): DS {
    const ret = existing_struct ? existing_struct : (new DataStruct() as DS);

    const dpath: DataPath = new DataPath(path, apiname, ret, DataTypes.STRUCT);
    ret.inheritFlag |= this.inheritFlag;
    ret.dpath = dpath;

    this.add(dpath);
    return ret;
  }

  customGet(getter: (this: ToolPropertyBase) => unknown): this {
    this.dpath!.customGet(getter);

    return this;
  }

  customGetSet(
    getter: (this: ToolPropertyBase) => unknown,
    setter: (this: ToolPropertyBase, val: unknown) => void
  ): this {
    this.dpath!.customGetSet(getter, setter);

    return this;
  }

  color3(path: string, apiname: string, uiname: string, description: string = uiname) {
    const ret = this.vec3(path, apiname, uiname, description);

    ret.data.units.dimension = "color";
    ret.range(0, 1);
    ret.simpleSlider();

    ret.noUnits();

    return ret;
  }

  color4(path: string, apiname: string, uiname: string, description = uiname) {
    const ret = this.vec4(path, apiname, uiname, description);

    ret.data.units.dimension = "color";
    ret.range(0, 1);
    ret.simpleSlider();

    ret.noUnits();

    return ret;
  }

  arrayList<T extends number = number>(
    path: string,
    apiname: string,
    structdef: DataStruct,
    uiname: string,
    description: string
  ): DataPath {
    const ret = this.list<number[], number, number>(path, apiname, {
      getIter(api: DataAPI, list: T[]) {
        return list[Symbol.iterator]();
      },
      getLength(api: DataAPI, list: T[]) {
        return list.length;
      },
      get(api: DataAPI, list: T[], key: number) {
        return list[key];
      },
      set(api: DataAPI, list: T[], key: number, val: T) {
        if (typeof key === "string") {
          key = parseInt(key);
        }

        if (key < 0 || key >= list.length) {
          throw new DataPathError("Invalid index " + key);
        }

        list[key] = val;
      },
      getKey(api: DataAPI, list: T[], value: T) {
        return list.indexOf(value);
      },
      getStruct(api: DataAPI, list: T[], key: string | number) {
        return structdef;
      },
    });

    return ret;
  }

  color3List(path: string, apiname: string, uiname: string, description: string): DataPath {
    return this.vectorList(3, path, apiname, uiname, description);
  }

  color4List(path: string, apiname: string, uiname: string, description: string): DataPath {
    return this.vectorList(4, path, apiname, uiname, description);
  }

  vectorList(
    size: number,
    path: string,
    apiname: string,
    uiname: string,
    description: string
  ): DataPath {
    let type;

    switch (size) {
      case 2:
        type = toolprop.Vec2Property;
        break;
      case 3:
      case 4:
        type = toolprop.Vec4Property;
    }

    if (type === undefined) {
      throw new DataPathError("Invalid size for vectorList; expected 2 3 or 4");
    }

    const pstruct = new DataStruct(undefined, "Vector");
    pstruct.vec3("", "co", "Coords", "Coordinates");

    type VecList = number[][];
    type Vec = number[];
    const ret = this.list<VecList, number, Vec>(path, apiname, {
      getIter(api: DataAPI, list: VecList) {
        return list[Symbol.iterator]();
      },
      getLength(api: DataAPI, list: VecList) {
        return list.length;
      },
      get(api: DataAPI, list: VecList, key: number) {
        return list[key];
      },
      set(api: DataAPI, list: VecList, key: number, val: Vec) {
        if (typeof key == "string") {
          key = parseInt(key);
        }

        if (key < 0 || key >= list.length) {
          throw new DataPathError("Invalid index " + key);
        }

        list[key] = val;
      },
      getKey(api: DataAPI, list: VecList, value: Vec) {
        return list.indexOf(value);
      },
      getStruct(api: DataAPI, list: VecList, key: number) {
        return pstruct;
      },
    });

    return ret;
  }

  bool(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.BoolProperty(undefined, { apiname, uiname, description });

    const dpath = new DataPath<CTX, boolean, STRUCT, toolprop.BoolProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  vec2(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.Vec2Property(undefined, { apiname, uiname, description });

    const dpath = new DataPath<CTX, Vector2Like, STRUCT, toolprop.Vec2Property>(
      path,
      apiname,
      prop
    );
    this.add(dpath);
    return dpath;
  }

  vec3(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.Vec3Property(undefined, { apiname, uiname, description });
    //prop.uiname = uiname;

    const dpath = new DataPath<CTX, Vector3Like, STRUCT, toolprop.Vec3Property>(
      path,
      apiname,
      prop
    );
    this.add(dpath);
    return dpath;
  }

  vec4(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.Vec4Property(undefined, { apiname, uiname, description });
    //prop.uiname = uiname;

    const dpath = new DataPath<CTX, Vector4Like, STRUCT, toolprop.Vec4Property>(
      path,
      apiname,
      prop
    );
    this.add(dpath);
    return dpath;
  }

  float(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.FloatProperty(0, { apiname, uiname, description });

    const dpath = new DataPath<CTX, number, STRUCT, toolprop.FloatProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  textblock(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.StringProperty(undefined, { apiname, uiname, description });
    prop.text.ui.multiline = true;

    const dpath = new DataPath<CTX, string, STRUCT, toolprop.StringProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  report(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.ReportProperty(undefined, { apiname, uiname, description });

    const dpath = new DataPath<CTX, string, STRUCT, toolprop.ReportProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  string(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new toolprop.StringProperty(undefined, { apiname, uiname, description });

    const dpath = new DataPath<CTX, string, STRUCT, toolprop.StringProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  int(path: string, apiname: string, uiname?: string, description?: string, prop?: IntProperty) {
    if (!prop) {
      prop = new toolprop.IntProperty(0, { apiname, uiname, description });
    }

    const dpath = new DataPath<CTX, number, STRUCT, IntProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  curve1d(path: string, apiname: string, uiname?: string, description?: string) {
    const prop = new Curve1DProperty(undefined, { apiname, uiname, description });

    const dpath = new DataPath<CTX, Curve1D, STRUCT, Curve1DProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  enum(path: string, apiname: string, enumdef: any, uiname?: string, description?: string) {
    let prop;

    if (enumdef instanceof toolprop.EnumProperty) {
      prop = enumdef;
    } else {
      prop = new toolprop.EnumProperty(undefined, { enum: enumdef, apiname, uiname, description });
    }

    const dpath = new DataPath<CTX, number, STRUCT, toolprop.EnumProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  list<ListType = any, KeyType = any, ObjType = any>(
    path: string,
    apiname: string,
    funcs:
      | ListIFace<DataAPI, ListType, KeyType, ObjType>
      | ListFuncs<DataAPI, ListType, KeyType, ObjType, CTX>
  ) {
    const array = new DataList<DataAPI, ListType, KeyType, ObjType, CTX>(funcs);
    const dpath = new DataPath<CTX, ListType, STRUCT, typeof array>(path, apiname, array);
    dpath.type = DataTypes.ARRAY;

    this.add(dpath);
    return dpath;
  }

  flags(path: string, apiname: string, enumdef: any, uiname?: string, description?: string) {
    const prop =
      enumdef instanceof toolprop.ToolPropertyBase
        ? (enumdef as toolprop.FlagProperty)
        : new toolprop.FlagProperty(undefined, { enum: enumdef, apiname, uiname, description });

    const dpath = new DataPath<CTX, number, STRUCT, toolprop.FlagProperty>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  remove(m: string | DataPath) {
    if (typeof m === "string") {
      m = this.pathmap[m];
    }

    if (!(m.apiname in this.pathmap)) {
      throw new Error("Member not in struct " + m.apiname);
    }

    delete this.pathmap[m.apiname];
    this.members.remove(m);
  }

  fromToolProp<P extends ToolPropertyBase, T = P["data"]>(
    path: string,
    prop: P,
    apiname = prop.apiname?.length ? prop.apiname : path
  ) {
    const dpath = new DataPath<CTX, T, STRUCT, P>(path, apiname, prop);
    this.add(dpath);
    return dpath;
  }

  add(dpath: DataPath) {
    if (dpath.apiname in this.pathmap) {
      if (window.DEBUG?.datapaths) {
        console.warn(
          "Overriding existing member '" + dpath.apiname + "' in datapath struct",
          this.name
        );
      }

      this.remove(this.pathmap[dpath.apiname]);
    }

    dpath.flag |= this.inheritFlag;

    this.members.push(dpath);
    dpath.parent = this;

    this.pathmap[dpath.apiname] = dpath;

    return this;
  }
}
