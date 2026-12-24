import type { DataAPI, DataStruct } from "../controller/controller";
import { registerPropertyStruct } from "../controller/property_structs";
import { EnumProperty, PropTypes } from "../toolsys/toolprop";
import type { Vector2 } from "../util/vectormath";
import { Curve1D } from "./curve1d";
import { CurveConstructors, CurveTypeData } from "./curve1d_base";
import { BSplineCurve } from "./curve1d_bspline";
import { EquationCurve, GuassianCurve } from "./curve1d_basic";
import { BounceCurve, EaseCurve, ElasticCurve, RandCurve, SimpleCurveBase } from "./curve1d_anim";

// Every path here writes through a custom setter that leaves the curve recomputed, because the
// setter also runs for an undo and a redo; the change callbacks of a property are not used,
// since DataPathSetOp copies them onto its own property and fires them before the write

/** The curve types offered by the type list, in registration order. */
function curveTypeItems() {
  const values: Record<string, number> = {};
  const uinames: Record<string, string> = {};
  const icons: Record<string, number> = {};

  CurveConstructors.forEach((cls, i) => {
    const def = cls.define();
    values[def.name] = i;
    uinames[def.name] = def.uiname ?? def.name;
    icons[def.name] = def.icon ?? -1;
  });

  return { values, uinames, icons };
}

function makeTypeEnum() {
  const { values, uinames, icons } = curveTypeItems();
  return new EnumProperty(0, {
    enum   : values,
    uiNames: uinames,
    icons,
    apiname: "generatorType",
    uiname : "Type",
  });
}

/** Tells the curve's widgets and listeners that the curve changed. */
function curveChanged(curve: Curve1D) {
  curve.redraw();
  curve._fireEvent("update", curve);
}

/** The same for a change to one of the curve's generators. */
function generatorChanged(gen: CurveTypeData) {
  gen.update();
  gen.redraw();

  const curve = gen.parent;
  if (curve instanceof Curve1D) {
    curve._fireEvent("update", curve);
  }
}

function defineCurve(api: DataAPI, generators: DataStruct[]) {
  const st = api.mapStruct(Curve1D, true);

  const typeEnum = makeTypeEnum();
  st.enum("generatorType", "generatorType", typeEnum, "Type").customGetSet<Curve1D>(
    function () {
      // a curve type registered after the api was built is added to the list here
      if (Object.keys(typeEnum.enum.values).length !== CurveConstructors.length) {
        const { values, uinames, icons } = curveTypeItems();
        typeEnum.updateDefinition(values).addUINames(uinames).addIcons(icons);
      }

      const active = this.dataref.generators.active;
      return CurveConstructors.indexOf(active.constructor as (typeof CurveConstructors)[number]);
    },
    function (value) {
      const cls = CurveConstructors[value];
      if (cls === undefined) {
        return;
      }

      this.dataref.setGenerator(cls);
      curveChanged(this.dataref);
    }
  );

  for (const key of ["xRange", "yRange"] as const) {
    st.vec2(key, key, key === "xRange" ? "X Range" : "Y Range")
      .uiRange(-10, 10)
      .noUnits()
      .customGetSet<Curve1D>(
        function () {
          return this.dataref[key];
        },
        function (value) {
          (this.dataref[key] as Vector2).load(value);
          curveChanged(this.dataref);
        }
      );
  }

  st.bool("clipToRange", "clipToRange", "Clip To Range").customGetSet<Curve1D>(
    function () {
      return this.dataref.clipToRange;
    },
    function (value) {
      this.dataref.clipToRange = !!value;
      curveChanged(this.dataref);
    }
  );

  st.dynamicStruct("active", "active", "Active Curve Type", undefined, generators);
  return st;
}

function defineBSpline(api: DataAPI) {
  const st = api.mapStruct(BSplineCurve, true);

  st.int("deg", "deg", "Degree")
    .range(1, 7)
    .noUnits()
    .customGetSet<BSplineCurve>(
      function () {
        return this.dataref.deg;
      },
      function (value) {
        // a slider drag writes unrounded values (J101)
        this.dataref.deg = Math.min(Math.max(Math.round(value), 1), 7);
        this.dataref.fullUpdate();
        generatorChanged(this.dataref);
      }
    );

  st.bool("interpolating", "interpolating", "Interpolating").customGetSet<BSplineCurve>(
    function () {
      return this.dataref.interpolating;
    },
    function (value) {
      this.dataref.interpolating = !!value;
      this.dataref.fullUpdate();
      generatorChanged(this.dataref);
    }
  );

  return st;
}

function defineEquation(api: DataAPI) {
  const st = api.mapStruct(EquationCurve, true);

  st.string("equation", "equation", "Equation").customGetSet<EquationCurve>(
    function () {
      return this.dataref.equation;
    },
    function (value) {
      this.dataref.equation = String(value);
      generatorChanged(this.dataref);
    }
  );

  return st;
}

function defineGuassian(api: DataAPI) {
  const st = api.mapStruct(GuassianCurve, true);
  const fields = [
    ["height", "Height"],
    ["offset", "Offset"],
    ["deviation", "STD Deviation"],
  ] as const;

  for (const [key, uiname] of fields) {
    st.float(key, key, uiname)
      .uiRange(-10, 10)
      .step(0.05)
      .noUnits()
      .customGetSet<GuassianCurve>(
        function () {
          return this.dataref[key];
        },
        function (value) {
          this.dataref[key] = value;
          generatorChanged(this.dataref);
        }
      );
  }

  return st;
}

/** A struct for one of the curves whose parameters `define().params` lists. */
function defineParamCurve(
  api: DataAPI,
  cls: typeof BounceCurve | typeof ElasticCurve | typeof EaseCurve | typeof RandCurve
) {
  const st = api.mapStruct(cls, true);
  const params = cls.define().params;

  for (const key in params) {
    const [uiname, , min, max] = params[key];

    if (min === SimpleCurveBase.BOOL_FLAG) {
      // stored as 1 or 0 (J99), shown as a check
      st.bool(key, key, uiname).customGetSet<SimpleCurveBase<string>>(
        function () {
          return !!this.dataref.params[key];
        },
        function (value) {
          this.dataref.params[key] = value ? 1 : 0;
          generatorChanged(this.dataref);
        }
      );
    } else {
      st.float(key, key, uiname)
        .uiRange(min, max)
        .noUnits()
        .customGetSet<SimpleCurveBase<string>>(
          function () {
            return this.dataref.params[key];
          },
          function (value) {
            this.dataref.params[key] = Number(value);
            generatorChanged(this.dataref);
          }
        );
    }
  }

  return st;
}

/**
 * Maps `Curve1D` and the built-in curve types onto `api`, so that a path may continue past a
 * curve property, as in `brush.falloff.active.deg`. An api does this by itself the first time it
 * resolves such a path; an app calls it to list the paths in its catalogue. Returns the struct of
 * `Curve1D`.
 */
export function defineCurve1DAPI(api: DataAPI): DataStruct {
  if (api.hasStruct(Curve1D)) {
    return api.mapStruct(Curve1D, false);
  }

  const generators = [
    defineBSpline(api),
    defineEquation(api),
    defineGuassian(api),
    ...[BounceCurve, ElasticCurve, EaseCurve, RandCurve].map((cls) => defineParamCurve(api, cls)),
  ];

  return defineCurve(api, generators);
}

registerPropertyStruct(PropTypes.CURVE, defineCurve1DAPI);
