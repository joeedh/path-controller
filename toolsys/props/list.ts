import { PropTypes } from "../toolprop_abstract";
import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import { ToolProperty, PropClasses, type OptionsOf, type ToolPropertyConstructor } from "./base";
import { Access } from "./access";
import { Elements } from "./elements";
import { takeField } from "./saved_fields";

const LIST_CATEGORIES = [Access, Elements] as const;

/**
 * List of other tool props (all of one type)
 */
export class ListProperty<ToolPropType extends ToolProperty = ToolProperty> //
  extends ToolProperty<ToolPropType[], PropTypes["PROPLIST"], typeof LIST_CATEGORIES>
{
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.ListProperty {
  prop  : abstract(ToolProperty) | this.elements.template;
  value : array(abstract(ToolProperty));
}`
  );
  static PROP_TYPE_ID = PropTypes.PROPLIST;
  static categories = LIST_CATEGORIES;
  static categoryDefaults = { access: { saveLastValue: false } };

  declare elements: Elements<ToolPropType>;
  value: ToolPropType[];

  /**
   * `template` is what a new element is a copy of. It can also be a property class, or the
   * `PropTypes` number of one.
   */
  constructor(
    template?: ToolProperty<unknown> | number | ToolPropertyConstructor,
    value: Iterable<unknown> = [],
    options?: Omit<OptionsOf<typeof LIST_CATEGORIES, PropTypes["PROPLIST"]>, "template">
  ) {
    super(options);

    const from = typeof template === "number" ? PropClasses[template] : template;
    this.elements.template = (
      from instanceof ToolProperty ? from.copy() : from && new (from as new () => ToolProperty)()
    ) as ToolPropType | undefined;
    this.value = [];

    for (const val of value) {
      this.push(val);
    }

    this.wasSet = false;
  }

  get length(): number {
    return this.value.length;
  }

  set length(val: number) {
    this.value.length = val;
  }

  splice(i: number, deleteCount: number, ...newItems: ToolPropType[]): ToolPropType[] {
    const deletedItems = this.value.splice(i, deleteCount, ...newItems);
    this.length = this.value.length;
    return deletedItems;
  }

  calcMemSize(): number {
    let tot = super.calcMemSize();

    const { template } = this.elements;
    let psize = template ? template.calcMemSize() + 8 : 8;
    if (!template && this.value.length > 0) {
      psize = this.value[0].calcMemSize();
    }

    tot += psize * this.value.length + 8;
    tot += 16;

    return tot;
  }

  equals(b: this): boolean {
    const lb = b;
    const l1 = this.value ? this.value.length : 0;
    const l2 = lb.value ? lb.value.length : 0;

    if (l1 !== l2) {
      return false;
    }

    for (let i = 0; i < l1; i++) {
      const prop1 = this.value[i];
      const prop2 = lb.value[i];

      let bad = prop1.constructor !== prop2.constructor;
      bad = bad || !prop1.equals(prop2);

      if (bad) {
        return false;
      }
    }

    return true;
  }

  copyTo(b: this): void {
    super.copyTo(b);

    // the category copies the reference
    b.elements.template = this.elements.template?.copy() as ToolPropType | undefined;
    b.value = this.value.map((prop) => prop.copy() as ToolPropType);
  }

  copy(): this {
    return super.copy() as this;
  }

  push(item?: ToolPropType | unknown): ToolPropType {
    if (!(item instanceof ToolProperty)) {
      const prop = this.elements.template!.copy() as ToolPropType;
      if (item !== undefined) {
        prop.setValue(item);
      }
      item = prop;
    }

    this.value.push(item as ToolPropType);
    return item as ToolPropType;
  }

  clear(): this {
    this.value.length = 0;
    return this;
  }

  getListItem(i: number): unknown {
    if (i < 0) {
      i += this.length;
    }
    return this.value[i].getValue();
  }

  setListItem(i: number, val: unknown): void {
    if (i < 0) {
      i += this.length;
    }
    this.value[i].setValue(val);
  }

  setValue(value?: Iterable<unknown>): void {
    this.clear();

    for (const item of value!) {
      const prop = this.push();

      if (typeof item !== "object") {
        prop.setValue(item);
      } else if (item instanceof prop.constructor) {
        (item as ToolPropType).copyTo(prop);
      } else {
        this.report(item);
        throw new Error("invalid value " + item);
      }
    }

    super.setValue(value as ToolPropType[] | undefined);
  }

  getValue(): ToolPropType[] {
    return this.value;
  }

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT(reader);
    this.elements.template = takeField(this, "prop") as ToolPropType | undefined;
  }

  [Symbol.iterator](): IterableIterator<ReturnType<ToolPropType["getValue"]>> {
    const list = this.value;

    return (function* () {
      for (const item of list) {
        yield item.getValue();
      }
    })() as unknown as IterableIterator<ReturnType<ToolPropType["getValue"]>>;
  }
}

ToolProperty.internalRegister(ListProperty);
