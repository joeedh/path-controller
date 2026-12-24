import type { JSONAny } from "../../controller";
import nstructjs from "../../util/struct";
import type { StructReader } from "../../util/nstructjs";
import { PropTypes } from "../toolprop_abstract";
import { ToolProperty, type OptionsOf } from "./base";
import { Access } from "./access";
import { FLAG_BITS } from "./flag_bits";
import { takeField } from "./saved_fields";
import { Text } from "./text";

const TEXT_CATEGORIES = [Access, Text] as const;

/** What the scripts of the two classes below share. */
const TEXT_SCRIPT = `
  data                  : string;
  multiLineIdleTimeout ?: int    | this.text.idleTimeout;
  richTextFormat       ?: string | this.text.richTextFormat;
`;

/** What `StringProperty` and `ReportProperty` do alike with their value. */
abstract class TextProperty<TYPE extends number> extends ToolProperty<
  string,
  TYPE,
  typeof TEXT_CATEGORIES
> {
  static categories = TEXT_CATEGORIES;

  declare text: Text;

  constructor(value?: string, options?: OptionsOf<typeof TEXT_CATEGORIES, TYPE>) {
    super(options);
    this.setValue(value ?? "");
  }

  calcMemSize(): number {
    return super.calcMemSize() + (this.data !== undefined ? this.data.length * 4 : 0) + 8;
  }

  equals(b: this): boolean {
    return this.data === b.data;
  }

  copyTo(b: this): void {
    super.copyTo(b);
    b.data = this.data;
  }

  getValue(): string {
    return this.data;
  }

  setValue(val: string): void {
    this.data = val;
    super.setValue(val);
  }

  /** How long a text area waits after a key before it writes, in milliseconds. */
  setIdleTimeout(timeout: number): this {
    this.text.idleTimeout = timeout;
    return this;
  }

  /** Should a text area be used to edit this property? */
  setMultiline(multiline: boolean): this {
    this.text.ui.multiline = multiline;
    return this;
  }

  /**
   * Should a rich text field edit this property? A format name (`"markdown"`) picks the
   * document format the field uses; `true` is the plain block form.
   */
  setRichText(state: boolean | string): this {
    this.text.ui.richText = state !== false;
    this.text.richTextFormat = typeof state === "string" ? state : undefined;
    return this;
  }

  loadSTRUCT(reader: StructReader<this>): void {
    super.loadSTRUCT(reader);

    this.text.load({
      idleTimeout   : takeField(this, "multiLineIdleTimeout") as number | undefined,
      richTextFormat: takeField(this, "richTextFormat") as string | undefined,
    });
  }

  // getVersionSTRUCT is provided by ToolProperty
  static migrateSTRUCT(
    schemaVersion: number,
    jsonOrProp: JSONAny,
    migrate: nstructjs.StructMigrateFinisher
  ): void {
    if (schemaVersion < 2) {
      if (jsonOrProp.multiLine) {
        jsonOrProp.flag |= FLAG_BITS.MULTILINE_STRING;
      }
      delete jsonOrProp.multiLine;

      // a property read from binary comes here after `loadSTRUCT`, and JSON comes before it
      const loaded: unknown = jsonOrProp;
      if (loaded instanceof TextProperty) {
        loaded.text.load({ idleTimeout: undefined });
      } else {
        delete jsonOrProp.multiLineIdleTimeout;
      }
    }

    // if we needed to exclude a field we could wrap migrate in a closure,
    // e.g. () => migrate(['field'])
    super.migrateSTRUCT(schemaVersion, jsonOrProp, migrate);
  }
}

export class StringProperty extends TextProperty<PropTypes["STRING"]> {
  static PROP_TYPE_ID = PropTypes.STRING;
  static STRUCT = nstructjs.inlineRegister(this, `StringProperty { ${TEXT_SCRIPT} }`);
}
ToolProperty.internalRegister(StringProperty);

/** A string that the app shows and the user cannot edit. */
export class ReportProperty extends TextProperty<PropTypes["REPORT"]> {
  static PROP_TYPE_ID = PropTypes.REPORT;
  static STRUCT = nstructjs.inlineRegister(this, `ReportProperty { ${TEXT_SCRIPT} }`);
}
ToolProperty.internalRegister(ReportProperty);
