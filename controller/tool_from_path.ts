import type { ToolOp } from "../toolsys/toolop";
import type { KeyMap } from "../util/simple_events";
import type { DataAPI } from "./controller";
import type { ContextLike } from "./controller_abstract";

/** The first key bound to the tool at `path`, in the areas' keymaps and then the screen's. */
export function findToolHotkey<CTX extends ContextLike>(
  api: DataAPI<CTX>,
  ctx: CTX,
  path: string
): string | undefined {
  const screen = (ctx as any).screen;

  function searchKeymap(keymap: KeyMap) {
    if (keymap === undefined) {
      return undefined;
    }

    let ret: string | undefined;

    function search(cb: (tool: string) => boolean) {
      if (ret) {
        return;
      }

      for (const hk of keymap) {
        if (typeof hk.action === "string" && cb(hk.action)) {
          ret = hk.buildString();
        }
      }
    }

    search((tool) => tool.trim() === path.trim());
    search((tool) => api._parsePathOverrides(tool).path === path.trim());

    return ret;
  }

  if (screen.sareas.length === 0) {
    return searchKeymap(screen.keymap);
  }

  //client might have its own area subclass with
  //getActiveArea defined (that's encouraged),
  //which is why we don't just call Area.getActiveArea
  const areacls = screen.sareas[0].area.constructor;
  const area = areacls.getActiveArea();

  if (area) {
    for (const keymap of area.getKeyMaps()) {
      const ret = searchKeymap(keymap);

      if (ret !== undefined) {
        return ret;
      }
    }
  }

  //search all other areas
  for (const sarea of screen.sareas) {
    if (!sarea.area) continue;

    for (const keymap of sarea.area.getKeyMaps()) {
      const ret = searchKeymap(keymap);

      if (ret) {
        return ret;
      }
    }
  }

  // then the screen's own keys, which a key press also reaches after the areas'
  const ret = searchKeymap(screen.keymap);
  if (ret) {
    return ret;
  }

  const own = api as unknown as { keymap?: KeyMap };
  return own.keymap ? searchKeymap(own.keymap) : undefined;
}

/** What `DataAPI.createTool` does: invokes the tool at `path`, then sets `inputs` on it. */
export function createToolAt<CTX extends ContextLike, T extends ToolOp = ToolOp>(
  api: DataAPI<CTX>,
  ctx: CTX,
  path: string,
  inputs: any
): T {
  let cls;
  let args;

  if (typeof path == "string") {
    //parseToolPath will raise DataPathError if path is malformed
    const tpath = api.resolveToolPath(path);

    cls = tpath.toolclass;
    args = tpath.args;
  } else {
    cls = path;
    args = {};
  }

  if (!cls) {
    debugger;
    console.error("Unknown tool " + path);
  }

  args = { ...args };

  // feed inputs to invoke
  const tooldef = (cls as any)._getFinalToolDef();
  if (inputs !== undefined) {
    for (const k in inputs) {
      if (!(k in tooldef.inputs)) {
        console.warn(cls!.tooldef().uiname + ': Unknown tool property "' + k + '"');
        continue;
      }

      if (!(k in args)) {
        args[k] = inputs[k];
      }
    }
  }

  const tool = cls!.invoke(ctx, args);

  if (inputs !== undefined) {
    for (const k in inputs) {
      if (!(k in tool.inputs)) {
        console.warn(cls!.tooldef().uiname + ': Unknown tool property "' + k + '"');
        continue;
      }

      (tool.inputs as any)[k].setValue(inputs[k]);
    }
  }

  return tool as T;
}
