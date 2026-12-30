import {Valid} from "@gesslar/toolkit"

import {
  KEY_ALIAS_LOOKUP,
  KEY_CODE_LOOKUP,
  KEY_MODIFIERS,
  KEY_UNKNOWN,
} from "./KeyCode.js"
import MudletModule from "./MudletModule.js"
import xmlText from "./xmlText.js"

/**
 * @import {Glog} from "@gesslar/toolkit"
 */

/**
 * Parses a chord string like "Ctrl+Shift+R" into its Qt key code and
 * modifier bitmask. Tokens are split on '+', categorised as modifier or
 * key, and the resulting modifier bits are OR'd together.
 *
 * Unknown tokens, a missing key, or a chord with more than one key
 * emit a warning via the supplied Glog instance but do not throw — the
 * resulting Mudlet package will still build, just with an obviously
 * broken binding that the author can fix.
 *
 * @param {string} chord - The raw chord string (e.g. "Ctrl+R")
 * @param {string} ownerName - Name of the owning Key, for diagnostics
 * @param {Glog} glog - Logger instance for diagnostic output
 * @returns {{keyCode: number, keyModifier: number}}
 */
const parseKeys = (chord, ownerName, glog) => {
  const trimmed = chord.trim()

  if(trimmed === "") {
    glog.warn(
      `Key '${ownerName}' has no 'keys' chord — Mudlet will load it but `+
      `the binding will never fire.`
    )

    return {keyCode: 0, keyModifier: 0}
  }

  // Split on '+' but keep a literal trailing '+' as a key token:
  // "Ctrl++" means Ctrl + Plus, and a bare "+" is just Plus. We detect
  // both by checking whether the chord ends with a '+' preceded by
  // another '+' or nothing (so normal separators don't get eaten).
  const isBarePlus = trimmed === "+"
  const endsWithPlusKey = isBarePlus || /\+\+$/.test(trimmed)
  const body = isBarePlus ? "" : endsWithPlusKey ? trimmed.slice(0, -2) : trimmed
  const rawTokens = body.split("+").map(t => t.trim()).filter(Boolean)

  if(endsWithPlusKey)
    rawTokens.push("+")

  let keyCode = 0
  let keyToken = null
  let keyModifier = 0

  for(const token of rawTokens) {
    const upper = token.toUpperCase()
    const modBit = KEY_MODIFIERS[upper]

    if(modBit !== undefined) {
      keyModifier |= modBit
      continue
    }

    if(keyToken !== null) {
      glog.warn(
        `Key '${ownerName}' chord '${chord}' has more than one non-modifier `+
        `token ('${keyToken}' and '${token}') — Mudlet only binds one key `+
        `per chord. Keeping '${keyToken}'.`
      )

      continue
    }

    const aliased = KEY_ALIAS_LOOKUP.get(upper) ?? token
    const code = KEY_CODE_LOOKUP.get(aliased.toUpperCase())

    if(code === undefined) {
      glog.warn(
        `Key '${ownerName}' chord '${chord}' has unknown key token `+
        `'${token}' — Mudlet will not recognise the binding.`
      )

      continue
    }

    keyToken = token
    keyCode = code
  }

  if(keyToken === null) {
    glog.warn(
      `Key '${ownerName}' chord '${chord}' has modifiers but no key — `+
      `Mudlet will not recognise the binding.`
    )
  }

  return {keyCode, keyModifier}
}

/**
 * The most each code can be. Mudlet takes a key code past Qt's last one
 * (Key_unknown) for no key at all, and reads both numbers as 32-bit integers.
 */
const CODE_LIMITS = Object.freeze({
  keyCode: KEY_UNKNOWN,
  keyModifier: 0x7fffffff,
})

/**
 * Reads a Qt code an author gave outright, as `keyCode` or `keyModifier`.
 *
 * @param {object} object - The raw definition object.
 * @param {string} field - The field to read, "keyCode" or "keyModifier".
 * @returns {number | null} The code, or null when the field was left out.
 */
const givenCode = (object, field) => {
  const raw = object[field]

  if(raw === undefined || raw === null || raw === "")
    return null

  // A number, or the string of digits JSON may carry one as. Number() alone
  // would also take "1e1", "0x10" and " 5 ".
  const value = typeof raw === "number"
    ? raw
    : typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN

  const max = CODE_LIMITS[field]

  Valid.assert(
    Number.isSafeInteger(value) && value >= 0 && value <= max,
    `Key '${object.name}' ${field} must be a whole number from 0 to ${max}, `+
    `the code Mudlet stores.`
  )

  return value
}

export default class Key extends MudletModule {
  #meta = new Map()

  /**
   * Creates a new Key binding.
   *
   * @param {object} [object] - Configuration object
   * @param {string} [object.keys] - The chord, e.g. "Ctrl+R" or "Shift+F5".
   *   Parsed into Qt keyCode and keyModifier internally. Modifier
   *   synonyms are accepted (Ctrl/Control, Cmd/Command/Meta/Win/Super,
   *   Alt/Opt/Option).
   * @param {string} [object.command] - Literal command to send when the
   *   key fires (only used when `script` is empty).
   * @param {number | string} [object.keyCode] - The Qt key code, given
   *   outright. Stands in for the key `keys` names.
   * @param {number | string} [object.keyModifier] - The Qt modifier bitmask,
   *   given outright. Stands in for the modifiers `keys` names.
   * @param {object} glog - Logger instance used for chord diagnostics
   */
  constructor(object={}, glog) {
    super(object)

    Valid.type(glog, "Glog")

    const {command="", keys=""} = object

    Valid.type(command, "String")
    Valid.type(keys, "String")

    // KeyGroup folders expose keys/command/script fields in the Mudlet
    // UI but Mudlet does not fire any of them at runtime. Auto-wrapped
    // folders arrive with everything empty, so there is nothing to
    // parse — skip the parse and zero the key fields. When an author
    // explicitly sets any of them on a folder, preserve their values
    // in the XML (no silent rewriting) but warn that Mudlet will not
    // act on them.
    if(this.isFolder === "yes") {
      const inertFields = []

      if(keys !== "")
        inertFields.push("keys")

      if(command !== "")
        inertFields.push("command")

      if(this.script !== "")
        inertFields.push("script")

      if(inertFields.length > 0) {
        glog.warn(
          `Key '${this.name}' is a folder (KeyGroup) and sets `+
          `${inertFields.join(", ")} — Mudlet does not fire bindings, `+
          `commands, or scripts at the folder level. Consider moving `+
          `them to a child Key.`
        )
      }
    }

    // A code given outright stands in for the chord: it is how a binding to a
    // key with no name is written. With a key code and no chord there is
    // nothing to parse, and nothing to warn about.
    const given = {
      keyCode: givenCode(object, "keyCode"),
      keyModifier: givenCode(object, "keyModifier"),
    }

    // Auto-wrap folder case: match Mudlet's TKey defaults so round-tripping
    // produces the same bytes Mudlet's own exporter writes. TKey.h:90-91:
    //   mKeyCode     = Qt::Key_unknown (0x01FFFFFF = 33554431)
    //   mKeyModifier = Qt::NoModifier  (0)
    const parsed = this.isFolder === "yes" && keys === ""
      ? {keyCode: KEY_UNKNOWN, keyModifier: 0}
      : keys === "" && given.keyCode !== null
        ? {keyCode: 0, keyModifier: 0}
        : parseKeys(keys, this.name, glog)

    const keyCode = given.keyCode ?? parsed.keyCode
    const keyModifier = given.keyModifier ?? parsed.keyModifier

    // A code given outright can still be no key: zero, or Qt's "unknown".
    if(
      this.isFolder !== "yes" && given.keyCode !== null &&
      (keyCode === 0 || keyCode === KEY_UNKNOWN)
    ) {
      glog.warn(
        `Key '${this.name}' keyCode ${keyCode} is no key — Mudlet will `+
        `show the binding as having none, and it will not fire.`
      )
    }

    this.#meta.set("command", command)
    this.#meta.set("keys", keys)
    this.#meta.set("keyCode", keyCode)
    this.#meta.set("keyModifier", keyModifier)
  }

  get command() {
    return this.#meta.get("command")
  }

  get keys() {
    return this.#meta.get("keys")
  }

  get keyCode() {
    return this.#meta.get("keyCode")
  }

  get keyModifier() {
    return this.#meta.get("keyModifier")
  }

  toJSON() {
    return Object.assign(
      super.toJSON(),
      {...Object.fromEntries(this.#meta)}
    )
  }

  fieldsXMLFragment() {
    const frag = super.fieldsXMLFragment()

    // Add elements in schema order (after name, packageName, script from Module)
    frag
      .last()
      .ele("command").txt(xmlText(this.command)).up()
      .ele("keyCode").txt(xmlText(this.keyCode)).up()
      .ele("keyModifier").txt(xmlText(this.keyModifier)).up()

    return frag
  }
}
