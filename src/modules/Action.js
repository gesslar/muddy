import {Valid} from "@gesslar/toolkit"

import MudletModule from "./MudletModule.js"
import xmlText from "./xmlText.js"

/*
  A button, which Mudlet calls an Action. At the top level a folder is a
  toolbar; a folder inside a toolbar is a menu; anything else is a button.

  The settings and their defaults are Mudlet's own: the names it reads from a
  package (XMLimport::readAction), and what a TAction holds before any of them
  is read.
*/

/** Settings that are either "yes" or "no", written as attributes. */
const FLAGS = Object.freeze(["isPushButton", "isFlatButton", "useCustomLayout"])

/**
 * muddler's shorter names for the three, each beside the one Mudlet uses.
 * Either may say "yes".
 */
const FLAG_NAMES = Object.freeze({
  isPushButton: "pushdown",
  isFlatButton: "flat",
  useCustomLayout: "customLayout",
})

/** Settings that are text. */
const TEXTS = Object.freeze(["css", "commandButtonUp", "commandButtonDown", "icon"])

/**
 * Settings Mudlet stores as one of a few numbers. Each has a word for every
 * number an author would choose, as a pattern type has a name for its code.
 * `numbers` are the ones Mudlet accepts, which may include one with no word.
 */
const CHOICES = Object.freeze({
  orientation: {
    words: {horizontal: 0, vertical: 1},
    numbers: [0, 1],
    default: 0,
  },
  // 1 was the bottom edge, which Mudlet stopped offering in 2009 and now reads
  // as the top. Its editor still starts a new button off with it, so packages
  // carry it.
  location: {
    words: {top: 0, left: 2, right: 3, floating: 4},
    numbers: [0, 1, 2, 3, 4],
    default: 0,
  },
  buttonRotation: {
    words: {none: 0, left: 1, right: 2},
    numbers: [0, 1, 2],
    default: 0,
  },
  // Whether a push-down button starts up (1) or down (2).
  mButtonState: {
    words: {up: 1, down: 2},
    numbers: [1, 2],
    default: 1,
  },
})

/**
 * Settings that are whole numbers within a range. Mudlet clamps a column count
 * to the editor's 0 to 99, and the filler offset to under the column count.
 */
const NUMBERS = Object.freeze({
  posX: {min: -Infinity, max: Infinity, default: 0},
  posY: {min: -Infinity, max: Infinity, default: 0},
  sizeX: {min: 0, max: Infinity, default: 0},
  sizeY: {min: 0, max: Infinity, default: 0},
  buttonColumn: {min: 0, max: 99, default: 1},
  buttonFillerOffset: {min: 0, max: 98, default: 0},
})

/**
 * The elements Mudlet writes for a button, in the order it writes them. The
 * filler offset follows the column count because Mudlet reads it against that.
 */
const ELEMENTS = Object.freeze([
  "css", "commandButtonUp", "commandButtonDown", "icon", "orientation",
  "location", "posX", "posY", "mButtonState", "sizeX", "sizeY", "buttonColumn",
  "buttonFillerOffset", "buttonRotation",
])

/**
 * Reads a whole number written as a number or as a string of digits, with a
 * leading minus allowed. Anything else, "1e1" and " 5 " included, is not one.
 *
 * @param {unknown} raw - The value from the definition.
 * @returns {number|null} The number, or null if it is not a whole number.
 */
function wholeNumber(raw) {
  if(typeof raw === "number")
    return Number.isSafeInteger(raw) ? raw : null

  if(typeof raw === "string" && /^-?\d+$/.test(raw)) {
    const value = Number(raw)

    return Number.isSafeInteger(value) ? value : null
  }

  return null
}

/**
 * A setting that was left out: absent, null, or an empty string.
 *
 * @param {unknown} raw - The value from the definition.
 * @returns {boolean} Whether there is nothing there.
 */
const missing = raw => raw === undefined || raw === null || raw === ""

/**
 * Words and numbers a choice setting takes, for an error message.
 *
 * @param {{words: Record<string, number>, numbers: Array<number>}} choice - The
 *   setting's table.
 * @returns {string} The words, then the numbers, as a sentence fragment.
 */
function choicesOf({words, numbers}) {
  const named = Object.keys(words).map(word => `"${word}"`).join(", ")

  return `one of ${named}, or a number from ${numbers.join(", ")}`
}

/**
 * The word for a choice setting's stored number, for writing a project back
 * out, or the number itself where it has no word.
 *
 * @param {string} field - The setting's name.
 * @param {number} value - The stored number.
 * @returns {string|number} The word, or the number.
 */
export function choiceWord(field, value) {
  const words = Object.hasOwn(CHOICES, field) ? CHOICES[field].words : {}

  return Object.keys(words).find(word => words[word] === value) ?? value
}

// A button's own orientation changes nothing in Mudlet, which lays buttons
// out by their toolbar's. Its editor starts one off as vertical all the same,
// and muddler writes that, so a button left to itself carries it here too.
const BUTTON_ORIENTATION = 1

/**
 * What each setting is when it is left out, for a toolbar or menu and for a
 * button. They differ in orientation alone.
 *
 * @param {boolean} isFolder - Whether the item is a toolbar or a menu.
 * @returns {Readonly<Record<string, string|number>>} The settings' defaults.
 */
export function defaultsFor(isFolder) {
  return isFolder ? DEFAULTS : BUTTON_DEFAULTS
}

/**
 * What each of a toolbar's or a menu's settings is when it is left out.
 *
 * @type {Readonly<Record<string, string|number>>}
 */
export const DEFAULTS = Object.freeze({
  ...Object.fromEntries(FLAGS.map(field => [field, "no"])),
  ...Object.fromEntries(TEXTS.map(field => [field, ""])),
  ...Object.fromEntries(
    Object.entries({...CHOICES, ...NUMBERS})
      .map(([field, setting]) => [field, setting.default])
  ),
})

const BUTTON_DEFAULTS = Object.freeze({
  ...DEFAULTS,
  orientation: BUTTON_ORIENTATION,
})

export default class Action extends MudletModule {
  #meta = new Map()

  /**
   * Creates a button, a menu or a toolbar.
   *
   * @param {object} [object] - The definition, as written in buttons.json.
   */
  constructor(object={}) {
    super(object)

    const owner = `Button '${object?.name}'`
    const defaults = defaultsFor(this.isFolder === "yes")

    for(const field of FLAGS) {
      const short = FLAG_NAMES[field]
      const given = [[field, object[field]], [short, object[short]]]
        .filter(([, value]) => value !== undefined && value !== null)

      for(const [name, value] of given) {
        Valid.assert(
          value === "yes" || value === "no",
          `${owner} ${name} must be 'yes' or 'no'.`
        )
      }

      const values = given.map(([, value]) => value)

      this.#meta.set(
        field,
        values.includes("yes") ? "yes" : values[0] ?? defaults[field]
      )
    }

    for(const field of TEXTS) {
      const value = object[field] ?? defaults[field]

      Valid.assert(typeof value === "string", `${owner} ${field} must be text.`)

      this.#meta.set(field, value)
    }

    for(const [field, choice] of Object.entries(CHOICES)) {
      const raw = object[field]
      // Own names only, so that "constructor" is not taken for a word.
      const named = typeof raw === "string" && Object.hasOwn(choice.words, raw)
      const value = missing(raw)
        ? defaults[field]
        : named ? choice.words[raw] : wholeNumber(raw)

      Valid.assert(
        choice.numbers.includes(value),
        `${owner} ${field} must be ${choicesOf(choice)}.`
      )

      this.#meta.set(field, value)
    }

    for(const [field, setting] of Object.entries(NUMBERS)) {
      const {min, max} = setting
      const raw = object[field]
      const value = missing(raw) ? defaults[field] : wholeNumber(raw)
      const some = Number.isFinite(min) ? ` of ${min} or more` : ""
      const range = Number.isFinite(max) ? ` from ${min} to ${max}` : some

      Valid.assert(
        value !== null && value >= min && value <= max,
        `${owner} ${field} must be a whole number${range}.`
      )

      this.#meta.set(field, value)
    }
  }

  /**
   * Warns about buttons Mudlet will not show. It draws each top-level folder
   * as a toolbar of what is inside, so a button with no toolbar around it has
   * nowhere to appear.
   *
   * @param {Array<Action>} modules - The top-level modules of a project.
   * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for warnings.
   */
  static checkTopLevel(modules, glog) {
    for(const module of modules) {
      if(module.isFolder === "yes")
        continue

      glog?.warn(
        `Button '${module.name}' is not inside a toolbar — Mudlet shows a `+
        `toolbar's buttons, and nothing for one at the top level. Put it in `+
        `a folder.`
      )
    }
  }

  get isPushButton() {
    return this.#meta.get("isPushButton")
  }

  get isFlatButton() {
    return this.#meta.get("isFlatButton")
  }

  get useCustomLayout() {
    return this.#meta.get("useCustomLayout")
  }

  get css() {
    return this.#meta.get("css")
  }

  get commandButtonUp() {
    return this.#meta.get("commandButtonUp")
  }

  get commandButtonDown() {
    return this.#meta.get("commandButtonDown")
  }

  get icon() {
    return this.#meta.get("icon")
  }

  get orientation() {
    return this.#meta.get("orientation")
  }

  get location() {
    return this.#meta.get("location")
  }

  get posX() {
    return this.#meta.get("posX")
  }

  get posY() {
    return this.#meta.get("posY")
  }

  get mButtonState() {
    return this.#meta.get("mButtonState")
  }

  get sizeX() {
    return this.#meta.get("sizeX")
  }

  get sizeY() {
    return this.#meta.get("sizeY")
  }

  get buttonColumn() {
    return this.#meta.get("buttonColumn")
  }

  get buttonFillerOffset() {
    return this.#meta.get("buttonFillerOffset")
  }

  get buttonRotation() {
    return this.#meta.get("buttonRotation")
  }

  toJSON() {
    return Object.assign(
      super.toJSON(),
      {...Object.fromEntries(this.#meta)}
    )
  }

  fieldsXMLFragment() {
    const frag = super.fieldsXMLFragment()
    const root = frag.first()

    for(const field of FLAGS)
      root.att(field, this.#meta.get(field))

    for(const field of ELEMENTS)
      root.ele(field).txt(xmlText(this.#meta.get(field))).up()

    return frag
  }
}
