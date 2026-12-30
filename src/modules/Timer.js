import {Valid} from "@gesslar/toolkit"

import MudletModule from "./MudletModule.js"
import xmlText from "./xmlText.js"

const DEFAULT_TIME = "00:00:00.000"

// The parts of a time an author may give one by one, in the order `time`
// writes them: the most each can hold, and how many digits it takes up.
const TIME_PARTS = Object.freeze([
  {field: "hours", max: 23, digits: 2},
  {field: "minutes", max: 59, digits: 2},
  {field: "seconds", max: 59, digits: 2},
  {field: "milliseconds", max: 999, digits: 3},
])

/**
 * Reads a whole number written as a number or as a string of digits, the two
 * ways JSON carries one. Anything else Number() would take, such as "1e1",
 * "0x10" or " 5 ", is not one.
 *
 * @param {unknown} raw - The value as it came from JSON.
 * @returns {number | null} The number, or null when it is not a whole number.
 */
function wholeNumber(raw) {
  if(typeof raw === "number")
    return Number.isInteger(raw) && raw >= 0 ? raw : null

  return typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : null
}

/**
 * Reads one part of a time as a whole number, zero when it is left out.
 *
 * @param {object} object - The raw definition object.
 * @param {{field: string, max: number, digits: number}} part - The part to read.
 * @returns {string} The part, zero-padded to its place in `time`.
 */
function timePart(object, {field, max, digits}) {
  const raw = object[field] ?? 0
  const value = raw === "" ? 0 : wholeNumber(raw)

  Valid.assert(
    value !== null && value <= max,
    `Timer '${object.name}' ${field} must be a whole number from 0 to ${max}.`
  )

  return String(value).padStart(digits, "0")
}

/**
 * Folds `hours`, `minutes`, `seconds` and `milliseconds` into the single `time`
 * Mudlet stores. A `time` the author gave stands as written.
 *
 * @param {object} object - The raw definition object.
 * @param {import("@gesslar/toolkit").Glog} [glog] - Logger for diagnostics.
 * @returns {object} A new object with `time` set and the parts removed.
 */
function translate(object, glog) {
  const result = {...object}
  const given = TIME_PARTS
    .map(({field}) => field)
    .filter(field => result[field] !== undefined && result[field] !== null)

  // Only a `time` that is missing or empty is built from the parts. Any other
  // value is the author's, and is held to `time`'s own format below.
  if(result.time === undefined || result.time === null || result.time === "") {
    const [hours, minutes, seconds, milliseconds] =
      TIME_PARTS.map(part => timePart(result, part))

    result.time = `${hours}:${minutes}:${seconds}.${milliseconds}`
  } else if(given.length > 0) {
    glog?.warn(
      `Timer '${result.name}' sets time and also ${given.join(", ")} — `+
      `time is used, and the rest is left out.`
    )
  }

  return result
}

export default class Timer extends MudletModule {
  #meta = new Map()

  constructor(object={}, glog) {
    const translated = translate(object, glog)
    super(translated)

    Valid.type(glog, "Glog")

    const {
      command="",
      time=DEFAULT_TIME,
      isTempTimer="no",
      isOffsetTimer="no"
    } = translated

    // Validate string fields
    Valid.type(command, "String")

    // Validate time format (hh:mm:ss.zzz)
    Valid.type(time, "String")
    const timePattern = /^[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}$/
    Valid.assert(timePattern.test(time), "time must match format hh:mm:ss.zzz")

    // Mudlet reads a time past the end of a day as no time at all.
    const parts = time.split(/[:.]/).map(Number)

    Valid.assert(
      TIME_PARTS.every(({max}, index) => parts[index] <= max),
      `Timer '${translated.name}' time must be from 00:00:00.000 to `+
      `23:59:59.999.`
    )

    // Validate yes/no attributes
    Valid.assert(isTempTimer === "yes" || isTempTimer === "no", "isTempTimer must be 'yes' or 'no'")
    Valid.assert(isOffsetTimer === "yes" || isOffsetTimer === "no", "isOffsetTimer must be 'yes' or 'no'")

    // TimerGroup folders expose time/command/script fields in the Mudlet
    // UI but Mudlet does not fire any of them at runtime. Preserve
    // whatever the author provided in the XML (no silent rewriting)
    // but warn that Mudlet will not act on them.
    if(this.isFolder === "yes") {
      const inertFields = []

      if(time !== DEFAULT_TIME)
        inertFields.push("time")

      if(command !== "")
        inertFields.push("command")

      if(this.script !== "")
        inertFields.push("script")

      if(inertFields.length > 0) {
        glog.warn(
          `Timer '${this.name}' is a folder (TimerGroup) and sets `+
          `${inertFields.join(", ")} — Mudlet does not fire times, `+
          `commands, or scripts at the folder level. Consider moving `+
          `them to a child Timer.`
        )
      }
    }

    // Store metadata
    this.#meta.set("command", command)
    this.#meta.set("time", time)
    this.#meta.set("isTempTimer", isTempTimer)
    this.#meta.set("isOffsetTimer", isOffsetTimer)
  }

  get command() {
    return this.#meta.get("command")
  }

  get time() {
    return this.#meta.get("time")
  }

  get isTempTimer() {
    return this.#meta.get("isTempTimer")
  }

  get isOffsetTimer() {
    return this.#meta.get("isOffsetTimer")
  }

  toJSON() {
    return Object.assign(
      super.toJSON(),
      {...Object.fromEntries(this.#meta)}
    )
  }

  fieldsXMLFragment() {
    const frag = super.fieldsXMLFragment()

    // Add timer-specific attributes
    const root = frag.first()
    root.att("isTempTimer", this.isTempTimer)
    root.att("isOffsetTimer", this.isOffsetTimer)

    // Add elements in schema order (after name, script, packageName from Module)
    frag
      .last()
      .ele("command").txt(xmlText(this.command)).up()
      .ele("time").txt(xmlText(this.time)).up()

    return frag
  }
}
