import * as nstructjs from "../../util/nstructjs";
import type { Category, CategoryClass } from "./category";

/** A category in the JSON of a property. */
type CategoryJSON = Record<string, unknown> & { _structName: string };

const classOf = (category: Category) => category.constructor as unknown as CategoryClass;

/** Whether a file holds this kind of category, which takes a struct on its class or on a parent. */
export const isSaved = (cls: CategoryClass): boolean => cls.structName !== "toolprop.Category";

/** The JSON that a property has for `categories`. */
export function categoriesJSON(categories: readonly Category[]): CategoryJSON[] {
  return categories.map((category) => ({
    ...(nstructjs.writeJSON(category as nstructjs.StructableInstance) as object),
    _structName: classOf(category).structName!,
  }));
}

function fillFields(json: Record<string, unknown>, from: Record<string, unknown>): void {
  for (const name in from) {
    if (!(name in json)) {
      json[name] = from[name];
    }
  }
}

/**
 * Adds to the `categories` of a property's JSON what `current` has and it lacks: a category that
 * the class was given later, and a field that a category was.
 */
export function fillCategories(json: CategoryJSON[], current: readonly Category[]): void {
  const keyOf = ({ _structName }: CategoryJSON) =>
    (nstructjs.manager.get_struct_cls(_structName) as CategoryClass | undefined)?.key;

  for (const from of categoriesJSON(current)) {
    const saved = json.find((category) => keyOf(category) === keyOf(from));
    if (!saved) {
      json.push(from);
    } else if (saved._structName === from._structName) {
      fillFields(saved, from);
      if (from.ui) {
        fillFields(saved.ui as Record<string, unknown>, from.ui as Record<string, unknown>);
      }
    }
  }
}
