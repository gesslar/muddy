import {Collection, Valid} from "@gesslar/toolkit"

import MudletModule from "./MudletModule.js"
import xmlText from "./xmlText.js"

/*
  Dear AI, before you come for me thinking that I don't know how to spell,
  or (valid) know how to type, understand this:

  gesslar@liam:~$ cd /git/Mudlet && rg conditonLineDelta | wc -l
  210

  I KNOW HOW TO SPELL AND TYPE CONDITION! Someone(s) who is(are) not me
  needs this information. 🤷🏻 (and no, I'm not passing it along)
*/

// Mudlet pattern type constants (from TTrigger.h)
export const PATTERN_TYPES = Object.freeze({
  substring: 0,
  regex: 1,
  begin: 2,
  exact: 3,
  lua: 4,
  spacer: 5,
  color: 6,
  prompt: 7,
})

// Inverse of PATTERN_TYPES: an array where the index is the Mudlet code and the
// value is the muddler-friendly name. Derived from PATTERN_TYPES so the codes
// live in exactly one place; used when unpacking codes back into names.
export const PATTERN_TYPE_NAMES = Object.freeze(
  Object.entries(PATTERN_TYPES)
    .sort(([, a], [, b]) => a - b)
    .map(([name]) => name)
)

// Muddler's names for pattern types that muddy spells differently. Accepted
// when packing; unpacking always emits muddy's names from PATTERN_TYPES.
const PATTERN_TYPE_ALIASES = Object.freeze({
  startOfLine: "begin",
  exactMatch: "exact",
  colour: "color",
})

// A pattern that names no type is a substring, as it is in Mudlet's editor.
const DEFAULT_PATTERN_TYPE = "substring"

// One side of a colour pattern: an ANSI colour number, or one of Mudlet's two
// words for "the profile's default colour" and "any colour".
const COLOR_PART = String.raw`(\d+|DEFAULT|IGNORE)`

// The friendly spelling of a colour pattern: "<fg>,<bg>", e.g. "2,0".
const COLOR_PAIR = new RegExp(String.raw`^\s*${COLOR_PART}\s*,\s*${COLOR_PART}\s*$`, "i")

// The spelling Mudlet holds once a package is loaded, and reads from a package
// as it stands (TTrigger::decodeColorPatternText). muddy writes this one.
const COLOR_STORED = new RegExp(String.raw`^ANSI_COLORS_F\{${COLOR_PART}\}_B\{${COLOR_PART}\}$`)

// The spelling Mudlet's own exports and save files use, e.g. "FG6BG2", in a
// numbering older than ANSI's that it converts as it reads
// (XMLimport::remapColorsToAnsiNumber). Mudlet looks for it anywhere in the
// text, so this does too.
const COLOR_SAVED = /FG(-?\d+)BG(-?\d+)/

// The old numbering's sixteen colours, as the ANSI numbers they stand for.
// Every other number is already ANSI.
const SAVED_TO_ANSI = Object.freeze({
  1: 8, 2: 0, 3: 9, 4: 1, 5: 10, 6: 2, 7: 11, 8: 3,
  9: 12, 10: 4, 11: 13, 12: 5, 13: 14, 14: 6, 15: 15, 16: 7,
})

// What the old numbering wrote for "any colour" and "the default colour". -1
// is Mudlet's own number for the default, which it also takes as written.
const SAVED_IGNORED = -2
const SAVED_DEFAULTS = Object.freeze([0, -1])

/**
 * Reads one side of a colour pattern in the spelling Mudlet exports.
 *
 * @param {string} text - The side's number, in the old numbering.
 * @returns {number | string} The ANSI number, or "IGNORE" or "DEFAULT".
 */
function savedSide(text) {
  const number = Number(text)

  if(number === SAVED_IGNORED)
    return COLOR_IGNORED

  if(SAVED_DEFAULTS.includes(number))
    return "DEFAULT"

  return SAVED_TO_ANSI[number] ?? number
}

const COLOR_IGNORED = "IGNORE"

// The highest ANSI colour number there is.
const COLOR_MAX = 255

// Mudlet's own colours for a highlight nobody chose colours for (TTrigger.h).
const DEFAULT_HIGHLIGHT_FG = "#ff0000"
const DEFAULT_HIGHLIGHT_BG = "#ffff00"

/**
 * Reads a colour pattern in any of its spellings into its two sides.
 *
 * @param {string} pattern - The pattern text: "2,0", "ANSI_COLORS_F{002}_B{000}"
 *   or, from a package Mudlet exported, "FG6BG2".
 * @returns {{fg: string, bg: string} | null} The two sides, as ANSI numbers
 *   without padding, or null when the text is none of the spellings or names
 *   a colour number there is no colour for.
 */
function colorSides(pattern) {
  // Text only: a list such as ["2", "0"] would otherwise be read as "2,0".
  if(typeof pattern !== "string")
    return null

  const match = COLOR_STORED.exec(pattern) ?? COLOR_PAIR.exec(pattern)
  const saved = match ? null : COLOR_SAVED.exec(pattern)

  if(!match && !saved)
    return null

  const [fg, bg] = saved
    ? saved.slice(1).map(savedSide)
    : match
      .slice(1)
      .map(side => /^\d+$/.test(side) ? Number(side) : side.toUpperCase())
  const noColor = side =>
    typeof side === "number" && (side < 0 || side > COLOR_MAX)

  if(noColor(fg) || noColor(bg))
    return null

  return {fg: String(fg), bg: String(bg)}
}

/**
 * Writes a colour pattern the way Mudlet holds it, numbers padded to three
 * digits as Mudlet pads them (TTrigger::createColorPatternText).
 *
 * @param {string} pattern - The pattern text, in any spelling.
 * @returns {string | null} The stored spelling, e.g. "ANSI_COLORS_F{002}_B{000}",
 *   or null when the text is not a colour pattern.
 */
export function storedColorPattern(pattern) {
  const sides = colorSides(pattern)

  if(!sides)
    return null

  const [fg, bg] = [sides.fg, sides.bg].map(side => side.padStart(3, "0"))

  return `ANSI_COLORS_F{${fg}}_B{${bg}}`
}

/**
 * Writes a colour pattern the way an author does: "<fg>,<bg>". The inverse of
 * {@link storedColorPattern}, used when unpacking.
 *
 * @param {string} pattern - The pattern text, in any spelling.
 * @returns {string | null} The friendly spelling, e.g. "2,0", or null when the
 *   text is not a colour pattern.
 */
export function friendlyColorPattern(pattern) {
  const sides = colorSides(pattern)

  return sides ? `${sides.fg},${sides.bg}` : null
}

/**
 * Resolves one entry of `patterns` to the text and code Mudlet stores for it.
 *
 * @param {{pattern?: string, type?: string}} entry - The pattern entry.
 * @param {string} owner - Name of the owning trigger, for diagnostics.
 * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for diagnostics.
 * @returns {{text: string, code: number}} The stored text and its type code.
 */
function storedPattern(entry, owner, glog) {
  Valid.assert(
    entry !== null && typeof entry === "object" && !Array.isArray(entry),
    `Trigger '${owner}' patterns must each be an object with 'pattern' `+
    `and 'type'.`
  )

  // A name, looked up among the tables' own names only: a list such as
  // ["regex"] would otherwise be read as its text, and "constructor" would
  // find what every object carries.
  const type = entry.type ?? DEFAULT_PATTERN_TYPE
  const own = (table, key) =>
    typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined
  const code = own(PATTERN_TYPES, own(PATTERN_TYPE_ALIASES, type) ?? type)

  Valid.assert(
    typeof type === "string",
    `Trigger '${owner}' has a pattern whose type is not a name, such as `+
    `"regex".`
  )
  Valid.assert(code !== undefined, `Unknown pattern type '${type}'`)

  // Mudlet matches a prompt on the prompt itself and keeps no text for it.
  if(code === PATTERN_TYPES.prompt)
    return {text: "", code}

  Valid.assert(
    typeof entry.pattern === "string",
    `Trigger '${owner}' has a ${type} pattern with no 'pattern' text.`
  )

  if(code !== PATTERN_TYPES.color)
    return {text: entry.pattern, code}

  return {text: storedColorText(entry.pattern, owner, glog), code}
}

/**
 * Turns a colour pattern's text into the spelling Mudlet holds, warning about
 * text Mudlet would match nothing with.
 *
 * @param {string} pattern - The pattern text, in any spelling.
 * @param {string} owner - The trigger's name, for messages.
 * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for warnings.
 * @returns {string} The stored spelling, or the text as given when it is not
 *   a colour pattern.
 */
function storedColorText(pattern, owner, glog) {
  const stored = storedColorPattern(pattern)

  // Like an unknown key, this still builds: the package loads, and the
  // pattern is plainly wrong where the author can see and fix it.
  if(stored === null) {
    glog?.warn(
      `Trigger '${owner}' colour pattern '${pattern}' is not `+
      `"<fg>,<bg>", each an ANSI colour number from 0 to ${COLOR_MAX}, `+
      `DEFAULT or IGNORE — Mudlet will not match it.`
    )

    return pattern
  }

  const {fg, bg} = colorSides(stored)

  if(fg === COLOR_IGNORED && bg === COLOR_IGNORED) {
    glog?.warn(
      `Trigger '${owner}' colour pattern '${pattern}' ignores both `+
      `the foreground and the background — Mudlet needs at least one `+
      `colour to match.`
    )
  }

  return stored
}

// Muddler JSON field name → Mudlet XML field name
const FIELD_MAP = Object.freeze({
  command: "mCommand",
  multiline: "isMultiline",
  multilineDelta: "conditonLineDelta",
  matchall: "isPerlSlashGOption",
  filter: "isFilterTrigger",
  fireLength: "mStayOpen",
  highlight: "isColorizerTrigger",
  highlightFG: "mFgColor",
  highlightBG: "mBgColor",
  soundFile: "mSoundFile",
})

// Fields that must be numeric after translation
const NUMERIC_FIELDS = new Set(["mStayOpen", "conditonLineDelta"])

// The colours a trigger carries. One left empty is one not set.
const COLOR_FIELDS = Object.freeze([
  "mFgColor", "mBgColor", "colorTriggerFgColor", "colorTriggerBgColor",
])

/**
 * Translates muddler-friendly JSON field names to the internal
 * Mudlet XML field names expected by the Trigger constructor.
 *
 * @param {object} object - The raw definition object.
 * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for diagnostics.
 * @returns {object} A new object with translated field names.
 */
function translate(object, glog) {
  const result = {...object}

  // patterns → regexCodeList + regexCodePropertyList
  if(result.patterns && !result.regexCodeList) {
    Valid.assert(
      Array.isArray(result.patterns),
      `Trigger '${result.name}' patterns must be a list.`
    )

    const stored = result.patterns.map(
      p => storedPattern(p, result.name, glog)
    )

    result.regexCodeList = stored.map(p => p.text)
    result.regexCodePropertyList = stored.map(p => p.code)
    delete result.patterns
  } else if(
    Array.isArray(result.regexCodeList) &&
    Array.isArray(result.regexCodePropertyList)
  ) {
    // Mudlet's own two lists, given outright. Their colour patterns are held
    // to the same spelling as any other.
    result.regexCodeList = result.regexCodeList.map((text, index) =>
      result.regexCodePropertyList[index] === PATTERN_TYPES.color &&
      typeof text === "string"
        ? storedColorText(text, result.name, glog)
        : text
    )
  }

  // Map friendly field names to internal names
  for(const [friendly, internal] of Object.entries(FIELD_MAP)) {
    if(friendly in result && !(internal in result)) {
      result[internal] = result[friendly]
      delete result[friendly]
    }
  }

  // An empty colour, as `--add` leaves the two highlight ones, takes the
  // default.
  for(const field of COLOR_FIELDS) {
    if(result[field] === "" || result[field] === null)
      delete result[field]
  }

  // Coerce string numerics
  for(const field of NUMERIC_FIELDS) {
    if(typeof result[field] === "string") {
      result[field] = parseInt(result[field], 10)
    }
  }

  // Derive boolean flags when not explicitly set
  if(!("isSoundTrigger" in result) && result.mSoundFile) {
    result.isSoundTrigger = "yes"
  }

  if(!("isColorTrigger" in result) && result.regexCodePropertyList) {
    const hasColor = result.regexCodePropertyList.includes(PATTERN_TYPES.color)
    if(hasColor) {
      result.isColorTrigger = "yes"
    }
  }

  // Mudlet exports one pair of flags for the whole trigger, saying whether the
  // colour last picked in its editor matches a foreground and a background. It
  // does not read them back on import. The last colour pattern stands in for
  // the last pick here.
  const lastColor =
    result.regexCodePropertyList?.lastIndexOf(PATTERN_TYPES.color) ?? -1
  const sides = lastColor === -1
    ? null
    : colorSides(result.regexCodeList?.[lastColor])

  if(sides) {
    if(!("isColorTriggerFg" in result))
      result.isColorTriggerFg = sides.fg === COLOR_IGNORED ? "no" : "yes"

    if(!("isColorTriggerBg" in result))
      result.isColorTriggerBg = sides.bg === COLOR_IGNORED ? "no" : "yes"
  }

  return result
}

export default class Trigger extends MudletModule {
  #meta = new Map()

  /**
   * Creates a trigger.
   *
   * @param {object} [object] - The definition, as written in triggers.json.
   * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for warnings.
   */
  constructor(object={}, glog) {
    const translated = translate(object, glog)
    super(translated)

    const {
      triggerType=0,
      conditonLineDelta=0,
      mStayOpen=0,
      mCommand="",
      mFgColor=DEFAULT_HIGHLIGHT_FG,
      mBgColor=DEFAULT_HIGHLIGHT_BG,
      mSoundFile="",
      colorTriggerFgColor="#000000",
      colorTriggerBgColor="#000000",
      regexCodeList=[],
      regexCodePropertyList=[],
      isTempTrigger="no",
      isMultiline="no",
      isPerlSlashGOption="no",
      isColorizerTrigger="no",
      isFilterTrigger="no",
      isSoundTrigger="no",
      isColorTrigger="no",
      isColorTriggerFg="no",
      isColorTriggerBg="no"
    } = translated

    // Validate triggerType (0-7)
    Valid.type(triggerType, "Number")
    Valid.assert(triggerType >= 0 && triggerType <= 7, "triggerType must be between 0 and 7")

    // Validate integer fields
    Valid.type(conditonLineDelta, "Number")
    Valid.type(mStayOpen, "Number")
    Valid.assert(mStayOpen >= 0, "mStayOpen must be non-negative")

    // Validate string fields
    Valid.type(mCommand, "String")
    Valid.type(mSoundFile, "String")

    // Validate color fields (hex or "transparent")
    const colorPattern = /^(#[0-9A-Fa-f]{6}|transparent)$/
    Valid.assert(colorPattern.test(mFgColor), "mFgColor must be hex color or 'transparent'")
    Valid.assert(colorPattern.test(mBgColor), "mBgColor must be hex color or 'transparent'")
    Valid.assert(colorPattern.test(colorTriggerFgColor), "colorTriggerFgColor must be hex color or 'transparent'")
    Valid.assert(colorPattern.test(colorTriggerBgColor), "colorTriggerBgColor must be hex color or 'transparent'")

    // Validate lists
    Valid.type(regexCodeList, "Array")
    Valid.assert(
      regexCodeList.length === 0 || Collection.isArrayUniform(regexCodeList, "String"),
      "regexCodeList must be an empty or String array"
    )

    Valid.type(regexCodePropertyList, "Array")
    Valid.assert(
      regexCodePropertyList.length === 0 || Collection.isArrayUniform(regexCodePropertyList, "Number"),
      "regexCodePropertyList must be an empty or Number array"
    )
    regexCodePropertyList.forEach(val => {
      Valid.assert(val >= 0 && val <= 7, "regexCodePropertyList values must be between 0 and 7")
    })

    // Validate yes/no attributes
    const yesNoFields = [
      "isTempTrigger", "isMultiline", "isPerlSlashGOption", "isColorizerTrigger",
      "isFilterTrigger", "isSoundTrigger", "isColorTrigger", "isColorTriggerFg", "isColorTriggerBg"
    ]
    const yesNoValues = {
      isTempTrigger,
      isMultiline,
      isPerlSlashGOption,
      isColorizerTrigger,
      isFilterTrigger,
      isSoundTrigger,
      isColorTrigger,
      isColorTriggerFg,
      isColorTriggerBg
    }

    yesNoFields.forEach(field => {
      Valid.assert(
        yesNoValues[field] === "yes" || yesNoValues[field] === "no",
        `${field} must be 'yes' or 'no'`
      )
    })

    // Store all metadata
    this.#meta.set("triggerType", triggerType)
    this.#meta.set("conditonLineDelta", conditonLineDelta)
    this.#meta.set("mStayOpen", mStayOpen)
    this.#meta.set("mCommand", mCommand)
    this.#meta.set("mFgColor", mFgColor)
    this.#meta.set("mBgColor", mBgColor)
    this.#meta.set("mSoundFile", mSoundFile)
    this.#meta.set("colorTriggerFgColor", colorTriggerFgColor)
    this.#meta.set("colorTriggerBgColor", colorTriggerBgColor)
    this.#meta.set("regexCodeList", regexCodeList)
    this.#meta.set("regexCodePropertyList", regexCodePropertyList)
    this.#meta.set("isTempTrigger", isTempTrigger)
    this.#meta.set("isMultiline", isMultiline)
    this.#meta.set("isPerlSlashGOption", isPerlSlashGOption)
    this.#meta.set("isColorizerTrigger", isColorizerTrigger)
    this.#meta.set("isFilterTrigger", isFilterTrigger)
    this.#meta.set("isSoundTrigger", isSoundTrigger)
    this.#meta.set("isColorTrigger", isColorTrigger)
    this.#meta.set("isColorTriggerFg", isColorTriggerFg)
    this.#meta.set("isColorTriggerBg", isColorTriggerBg)
  }

  get triggerType() {
    return this.#meta.get("triggerType")
  }

  get conditonLineDelta() {
    return this.#meta.get("conditonLineDelta")
  }

  get mStayOpen() {
    return this.#meta.get("mStayOpen")
  }

  get mCommand() {
    return this.#meta.get("mCommand")
  }

  get mFgColor() {
    return this.#meta.get("mFgColor")
  }

  get mBgColor() {
    return this.#meta.get("mBgColor")
  }

  get mSoundFile() {
    return this.#meta.get("mSoundFile")
  }

  get colorTriggerFgColor() {
    return this.#meta.get("colorTriggerFgColor")
  }

  get colorTriggerBgColor() {
    return this.#meta.get("colorTriggerBgColor")
  }

  get regexCodeList() {
    return this.#meta.get("regexCodeList")
  }

  get regexCodePropertyList() {
    return this.#meta.get("regexCodePropertyList")
  }

  get isTempTrigger() {
    return this.#meta.get("isTempTrigger")
  }

  get isMultiline() {
    return this.#meta.get("isMultiline")
  }

  get isPerlSlashGOption() {
    return this.#meta.get("isPerlSlashGOption")
  }

  get isColorizerTrigger() {
    return this.#meta.get("isColorizerTrigger")
  }

  get isFilterTrigger() {
    return this.#meta.get("isFilterTrigger")
  }

  get isSoundTrigger() {
    return this.#meta.get("isSoundTrigger")
  }

  get isColorTrigger() {
    return this.#meta.get("isColorTrigger")
  }

  get isColorTriggerFg() {
    return this.#meta.get("isColorTriggerFg")
  }

  get isColorTriggerBg() {
    return this.#meta.get("isColorTriggerBg")
  }

  toJSON() {
    return Object.assign(
      super.toJSON(),
      {...Object.fromEntries(this.#meta)}
    )
  }

  fieldsXMLFragment() {
    const frag = super.fieldsXMLFragment()

    // Add trigger-specific attributes
    const root = frag.first()
    root.att("isTempTrigger", this.isTempTrigger)
    root.att("isMultiline", this.isMultiline)
    root.att("isPerlSlashGOption", this.isPerlSlashGOption)
    root.att("isColorizerTrigger", this.isColorizerTrigger)
    root.att("isFilterTrigger", this.isFilterTrigger)
    root.att("isSoundTrigger", this.isSoundTrigger)
    root.att("isColorTrigger", this.isColorTrigger)
    root.att("isColorTriggerFg", this.isColorTriggerFg)
    root.att("isColorTriggerBg", this.isColorTriggerBg)

    // Add elements in schema order
    frag
      .last()
      .ele("triggerType").txt(xmlText(this.triggerType)).up()
      .ele("conditonLineDelta").txt(xmlText(this.conditonLineDelta)).up()
      .ele("mStayOpen").txt(xmlText(this.mStayOpen)).up()
      .ele("mCommand").txt(xmlText(this.mCommand)).up()
      .ele("mFgColor").txt(xmlText(this.mFgColor)).up()
      .ele("mBgColor").txt(xmlText(this.mBgColor)).up()
      .ele("mSoundFile").txt(xmlText(this.mSoundFile)).up()
      .ele("colorTriggerFgColor").txt(xmlText(this.colorTriggerFgColor)).up()
      .ele("colorTriggerBgColor").txt(xmlText(this.colorTriggerBgColor)).up()

    // Add regexCodeList
    const regexList = frag.last().ele("regexCodeList")
    this.regexCodeList.forEach(code => {
      regexList.ele("string").txt(xmlText(code))
    })
    regexList.up()

    // Add regexCodePropertyList
    const propertyList = frag.last().ele("regexCodePropertyList")
    this.regexCodePropertyList.forEach(prop => {
      propertyList.ele("integer").txt(xmlText(prop))
    })
    propertyList.up()

    return frag
  }
}
