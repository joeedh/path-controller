import nstructjs from "../../util/struct";
import { Category, FieldSet, type FieldsOf } from "./category";

/** Which kind of field a string is edited in. */
export class TextHints extends FieldSet {
  static readonly fields: FieldsOf<TextHints> = {
    multiline: { type: "bool", default: false },
    richText : { type: "bool", default: false },
  };
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.TextHints {
  multiline : bool;
  richText  : bool;
}`
  );

  /** A text area. */
  declare multiline: boolean;
  /** A rich text field. */
  declare richText: boolean;
}

/** The value is a string. */
export class Text extends Category<string> {
  static readonly key = "text";
  static readonly fields: FieldsOf<Text> = {
    richTextFormat: { type: "string", default: undefined },
    idleTimeout   : { type: "int", default: undefined },
  };
  static readonly hints = TextHints;
  static STRUCT = nstructjs.inlineRegister(
    this,
    `
toolprop.Text {
  richTextFormat : optional(string);
  idleTimeout    : optional(int);
  ui             : toolprop.TextHints;
}`
  );

  /** The document format a rich text field edits the string as. `undefined` is the plain one. */
  declare richTextFormat: string | undefined;
  /** How long a text area waits after a key before it writes, in milliseconds. */
  declare idleTimeout: number | undefined;

  declare readonly ui: TextHints;
}
