import MudletModule from "./MudletModule.js";
export declare const PATTERN_TYPES: Readonly<{
    substring: 0;
    regex: 1;
    begin: 2;
    exact: 3;
    lua: 4;
    spacer: 5;
    color: 6;
    prompt: 7;
}>;
export declare const PATTERN_TYPE_NAMES: readonly string[];
/**
 * Writes a colour pattern the way Mudlet holds it, numbers padded to three
 * digits as Mudlet pads them (TTrigger::createColorPatternText).
 *
 * @param {string} pattern - The pattern text, in any spelling.
 * @returns {string | null} The stored spelling, e.g. "ANSI_COLORS_F{002}_B{000}",
 *   or null when the text is not a colour pattern.
 */
export declare function storedColorPattern(pattern: string): string | null;
/**
 * Writes a colour pattern the way an author does: "<fg>,<bg>". The inverse of
 * {@link storedColorPattern}, used when unpacking.
 *
 * @param {string} pattern - The pattern text, in any spelling.
 * @returns {string | null} The friendly spelling, e.g. "2,0", or null when the
 *   text is not a colour pattern.
 */
export declare function friendlyColorPattern(pattern: string): string | null;
export default class Trigger extends MudletModule {
    #private;
    /**
     * Creates a trigger.
     *
     * @param {object} [object] - The definition, as written in triggers.json.
     * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for warnings.
     */
    constructor(object?: object, glog?: import("@gesslar/toolkit").Glog);
    get triggerType(): any;
    get conditonLineDelta(): any;
    get mStayOpen(): any;
    get mCommand(): any;
    get mFgColor(): any;
    get mBgColor(): any;
    get mSoundFile(): any;
    get colorTriggerFgColor(): any;
    get colorTriggerBgColor(): any;
    get regexCodeList(): any;
    get regexCodePropertyList(): any;
    get isTempTrigger(): any;
    get isMultiline(): any;
    get isPerlSlashGOption(): any;
    get isColorizerTrigger(): any;
    get isFilterTrigger(): any;
    get isSoundTrigger(): any;
    get isColorTrigger(): any;
    get isColorTriggerFg(): any;
    get isColorTriggerBg(): any;
    toJSON(): any;
    fieldsXMLFragment(): any;
}
//# sourceMappingURL=Trigger.d.ts.map