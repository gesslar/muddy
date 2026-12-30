import MudletModule from "./MudletModule.js";
/**
 * The word for a choice setting's stored number, for writing a project back
 * out, or the number itself where it has no word.
 *
 * @param {string} field - The setting's name.
 * @param {number} value - The stored number.
 * @returns {string|number} The word, or the number.
 */
export declare function choiceWord(field: string, value: number): string | number;
/**
 * What each setting is when it is left out, for a toolbar or menu and for a
 * button. They differ in orientation alone.
 *
 * @param {boolean} isFolder - Whether the item is a toolbar or a menu.
 * @returns {Readonly<Record<string, string|number>>} The settings' defaults.
 */
export declare function defaultsFor(isFolder: boolean): Readonly<Record<string, string | number>>;
/**
 * What each of a toolbar's or a menu's settings is when it is left out.
 *
 * @type {Readonly<Record<string, string|number>>}
 */
export declare const DEFAULTS: Readonly<Record<string, string | number>>;
export default class Action extends MudletModule {
    #private;
    /**
     * Creates a button, a menu or a toolbar.
     *
     * @param {object} [object] - The definition, as written in buttons.json.
     */
    constructor(object?: object);
    /**
     * Warns about buttons Mudlet will not show. It draws each top-level folder
     * as a toolbar of what is inside, so a button with no toolbar around it has
     * nowhere to appear.
     *
     * @param {Array<Action>} modules - The top-level modules of a project.
     * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for warnings.
     */
    static checkTopLevel(modules: Array<Action>, glog?: import("@gesslar/toolkit").Glog): void;
    get isPushButton(): any;
    get isFlatButton(): any;
    get useCustomLayout(): any;
    get css(): any;
    get commandButtonUp(): any;
    get commandButtonDown(): any;
    get icon(): any;
    get orientation(): any;
    get location(): any;
    get posX(): any;
    get posY(): any;
    get mButtonState(): any;
    get sizeX(): any;
    get sizeY(): any;
    get buttonColumn(): any;
    get buttonFillerOffset(): any;
    get buttonRotation(): any;
    toJSON(): any;
    fieldsXMLFragment(): any;
}
//# sourceMappingURL=Action.d.ts.map