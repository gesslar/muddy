import {describe, it, mock} from "node:test"
import assert from "node:assert/strict"
import {Glog} from "@gesslar/toolkit"

import Timer from "../../src/modules/Timer.js"

/**
 * A Glog whose warnings are captured rather than printed.
 *
 * @returns {{glog: Glog, warnings: () => Array<string>}} The logger, and a
 *   reader for the warnings it was given.
 */
function quietGlog() {
  const glog = new Glog().withName("TEST").noDisplayName()
  const warn = mock.method(glog, "warn", () => {})

  return {glog, warnings: () => warn.mock.calls.map(c => String(c.arguments[0]))}
}

/**
 * Builds a timer from the given fields and returns the time it was packed to.
 *
 * @param {object} fields - Timer fields besides the name.
 * @returns {string} The packed `time`.
 */
function timeFor(fields) {
  return new Timer({name: "T", ...fields}, quietGlog().glog).time
}

describe("Timer", () => {
  describe("time given in parts", () => {
    // Regression: hours/minutes/seconds/milliseconds were dropped, and the
    // timer was built with a time of zero, which Mudlet will not run.
    const cases = [
      [{minutes: "15"}, "00:15:00.000"],
      [{minutes: 15}, "00:15:00.000"],
      [{hours: 1}, "01:00:00.000"],
      [{seconds: "5"}, "00:00:05.000"],
      [{milliseconds: "250"}, "00:00:00.250"],
      [{milliseconds: 5}, "00:00:00.005"],
      [{milliseconds: "7"}, "00:00:00.007"],
      [{hours: 1, seconds: "5", milliseconds: "250"}, "01:00:05.250"],
      [{hours: "1", minutes: "2", seconds: "3", milliseconds: "4"}, "01:02:03.004"],
      [{hours: 23, minutes: 59, seconds: 59, milliseconds: 999}, "23:59:59.999"],
      [{hours: 0, minutes: 0, seconds: 0, milliseconds: 0}, "00:00:00.000"],
      [{hours: "0", minutes: "0", seconds: "0", milliseconds: "0"}, "00:00:00.000"],
    ]

    for(const [fields, expected] of cases) {
      it(`should pack ${JSON.stringify(fields)} to ${expected}`, () => {
        assert.equal(timeFor(fields), expected)
      })
    }

    it("should read leading zeros as the number they pad", () => {
      assert.equal(timeFor({minutes: "05"}), "00:05:00.000")
      assert.equal(timeFor({milliseconds: "007"}), "00:00:00.007")
      assert.equal(timeFor({hours: "0023"}), "23:00:00.000")
    })

    it("should count a part left empty or null as zero", () => {
      assert.equal(timeFor({minutes: "", seconds: 3}), "00:00:03.000")
      assert.equal(timeFor({hours: null, seconds: 3}), "00:00:03.000")
      assert.equal(timeFor({hours: undefined, seconds: 3}), "00:00:03.000")
    })

    it("should fall back to zero when nothing gives a time", () => {
      assert.equal(timeFor({}), "00:00:00.000")
      assert.equal(timeFor({time: ""}), "00:00:00.000")
      assert.equal(timeFor({time: null}), "00:00:00.000")
    })

    it("should build from the parts when time is empty", () => {
      assert.equal(timeFor({time: "", minutes: 3}), "00:03:00.000")
      assert.equal(timeFor({time: null, minutes: 3}), "00:03:00.000")
    })

    it("should not carry the parts into the module", () => {
      const json = new Timer(
        {name: "T", hours: 1, minutes: 2, seconds: 3, milliseconds: 4},
        quietGlog().glog
      ).toJSON()

      for(const field of ["hours", "minutes", "seconds", "milliseconds"])
        assert.equal(field in json, false, field)

      assert.equal(json.time, "01:02:03.004")
    })

    it("should leave the definition it was given untouched", () => {
      const definition = {name: "T", minutes: "15"}
      new Timer(definition, quietGlog().glog)

      assert.deepEqual(definition, {name: "T", minutes: "15"})
    })
  })

  describe("time given whole", () => {
    it("should keep a time as written", () => {
      assert.equal(timeFor({time: "00:00:02.000"}), "00:00:02.000")
      assert.equal(timeFor({time: "12:34:56.789"}), "12:34:56.789")
    })

    it("should use time over the parts, and say so", () => {
      const {glog, warnings} = quietGlog()
      const timer = new Timer(
        {name: "Both", time: "00:00:02.000", minutes: 15, seconds: "9"}, glog
      )

      assert.equal(timer.time, "00:00:02.000")
      assert.equal(warnings().length, 1)
      assert.match(warnings()[0], /Both/)
      assert.match(warnings()[0], /minutes, seconds/)
    })

    it("should not warn when the parts are absent or null", () => {
      const {glog, warnings} = quietGlog()
      new Timer({name: "T", time: "00:00:02.000", minutes: null}, glog)

      assert.deepEqual(warnings(), [])
    })

    it("should not check parts that time overrides", () => {
      assert.equal(timeFor({time: "00:00:02.000", minutes: 99}), "00:00:02.000")
    })

    const badTimes = [
      "15:00", "1:2:3.4", "00:00:00", "00:00:00.0000", "000:00:00.000",
      " 00:00:00.000", "00:00:00.000 ", "00-00-00.000", "aa:bb:cc.ddd",
      "15", "0",
    ]

    for(const time of badTimes) {
      it(`should reject the time ${JSON.stringify(time)}`, () => {
        assert.throws(() => timeFor({time}), /time must match format/)
      })
    }

    // Regression: a time with the right shape and a part past its limit built
    // as written. Mudlet reads such a time as none, and never runs the timer.
    const pastTheDay = [
      "00:00:60.000", "00:00:75.000", "00:60:00.000", "00:99:00.000",
      "24:00:00.000", "99:00:00.000", "99:99:99.999", "23:59:60.999",
      "23:60:59.999", "24:59:59.999",
    ]

    for(const time of pastTheDay) {
      it(`should reject the time ${JSON.stringify(time)}, which is past a limit`, () => {
        assert.throws(
          () => timeFor({time}),
          /Timer 'T' time must be from 00:00:00\.000 to 23:59:59\.999/
        )
      })
    }

    for(const time of ["00:00:00.000", "23:59:59.999", "00:00:59.999", "00:59:00.000", "23:00:00.000", "00:00:00.999"]) {
      it(`should take the time ${JSON.stringify(time)}, which is at a limit`, () => {
        assert.equal(timeFor({time}), time)
      })
    }

    it("should hold a folder's time to the same limits", () => {
      assert.throws(
        () => timeFor({isFolder: "yes", time: "00:00:75.000"}),
        /time must be from/
      )
    })

    // A time of the wrong type is the author's mistake to hear about. It must
    // not be taken for "no time" and quietly rebuilt from the parts.
    for(const time of [0, 5, 1.5, false, true, [], {}, ["00:00:02.000"]]) {
      it(`should reject a time that is ${JSON.stringify(time)}, not a string`, () => {
        assert.throws(() => timeFor({time, minutes: 15}))
      })
    }
  })

  describe("parts that are not whole numbers in range", () => {
    const limits = {hours: 23, minutes: 59, seconds: 59, milliseconds: 999}

    for(const [field, max] of Object.entries(limits)) {
      const message = new RegExp(
        `Timer 'T' ${field} must be a whole number from 0 to ${max}\\.`
      )

      const bad = [
        max + 1, String(max + 1), 100000, -1, "-1", "+1", 1.5, "1.5", "1,5",
        "abc", "1e1", "0x10", "0b1", " 5", "5 ", " ", "5s", "five",
        "１２", true, false, "yes", "no", [5], ["5"], {}, {value: 5},
        NaN, Infinity, -Infinity,
      ]

      for(const value of bad) {
        const shown = typeof value === "number" ? String(value) : JSON.stringify(value)

        it(`should reject ${field}: ${shown}`, () => {
          assert.throws(() => timeFor({[field]: value}), message)
        })
      }

      it(`should take ${field} at its limit of ${max}`, () => {
        assert.doesNotThrow(() => timeFor({[field]: max}))
        assert.doesNotThrow(() => timeFor({[field]: String(max)}))
      })
    }

    it("should name the timer and the part at fault", () => {
      assert.throws(
        () => new Timer({name: "Anti idle", seconds: 60}, quietGlog().glog),
        /Timer 'Anti idle' seconds must be a whole number from 0 to 59\./
      )
    })

    it("should reject one bad part among good ones", () => {
      assert.throws(
        () => timeFor({hours: 1, minutes: 2, seconds: 3, milliseconds: 1000}),
        /milliseconds must be a whole number from 0 to 999/
      )
    })
  })

  describe("folders", () => {
    it("should warn that a folder's time, given in parts, is not fired", () => {
      const {glog, warnings} = quietGlog()
      new Timer({name: "Group", isFolder: "yes", minutes: 5}, glog)

      assert.equal(warnings().length, 1)
      assert.match(warnings()[0], /Group.*folder.*time/)
    })

    it("should not warn about a folder with no time", () => {
      const {glog, warnings} = quietGlog()
      new Timer({name: "Group", isFolder: "yes"}, glog)

      assert.deepEqual(warnings(), [])
    })
  })

  describe("logger", () => {
    it("should still require a Glog", () => {
      assert.throws(() => new Timer({name: "T", minutes: 5}), /Glog/)
      assert.throws(() => new Timer({name: "T", minutes: 5}, {warn() {}}), /Glog/)
    })

    // The time-and-parts warning has nowhere to go without a logger. The
    // failure must still be the missing Glog, and not a crash on the warning.
    it("should name the missing Glog when it also has a warning to give", () => {
      assert.throws(
        () => new Timer({name: "T", time: "00:00:01.000", minutes: 5}),
        /Glog/
      )
    })
  })
})
