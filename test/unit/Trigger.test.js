import {describe, it, mock} from "node:test"
import assert from "node:assert/strict"
import Trigger, {
  friendlyColorPattern,
  PATTERN_TYPE_NAMES,
  PATTERN_TYPES,
  storedColorPattern,
} from "../../src/modules/Trigger.js"

/**
 * A stand-in logger that keeps the warnings it is given.
 *
 * @returns {{glog: {warn: Function}, warnings: () => Array<string>}} The
 *   logger, and a reader for its warnings.
 */
function quietGlog() {
  const warn = mock.fn()

  return {glog: {warn}, warnings: () => warn.mock.calls.map(c => String(c.arguments[0]))}
}

/**
 * Builds a trigger around the given patterns.
 *
 * @param {Array<object>} patterns - The `patterns` list.
 * @param {object} [extra] - Further trigger fields.
 * @param {object} [glog] - Logger to hand the trigger.
 * @returns {Trigger} The trigger.
 */
function triggerWith(patterns, extra={}, glog) {
  return new Trigger({name: "test", patterns, ...extra}, glog)
}

/**
 * Builds a trigger around one colour pattern.
 *
 * @param {unknown} pattern - The colour pattern text.
 * @param {object} [extra] - Further trigger fields.
 * @param {object} [glog] - Logger to hand the trigger.
 * @returns {Trigger} The trigger.
 */
function colourTrigger(pattern, extra={}, glog) {
  return triggerWith([{pattern, type: "color"}], extra, glog)
}

/**
 * Builds a trigger from a single pattern of the given type and returns the
 * Mudlet code it was packed to.
 *
 * @param {string} type - Pattern type name.
 * @returns {number} The packed regexCodePropertyList code.
 */
function codeFor(type) {
  const trigger = new Trigger({
    name: "test",
    patterns: [{pattern: "x", type}],
  })

  return trigger.regexCodePropertyList[0]
}

describe("Trigger", () => {
  describe("pattern types", () => {
    it("should pack muddy's names to their Mudlet codes", () => {
      for(const [name, code] of Object.entries(PATTERN_TYPES)) {
        assert.equal(codeFor(name), code, name)
      }
    })

    // Regression: #94 — muddler's vocabulary failed the build.
    it("should accept muddler's names as aliases", () => {
      assert.equal(codeFor("startOfLine"), PATTERN_TYPES.begin)
      assert.equal(codeFor("exactMatch"), PATTERN_TYPES.exact)
      assert.equal(codeFor("colour"), PATTERN_TYPES.color)
    })

    it("should mark a colour pattern as a color trigger", () => {
      const trigger = new Trigger({
        name: "test",
        patterns: [{pattern: "x", type: "colour"}],
      })

      assert.equal(trigger.isColorTrigger, "yes")
    })

    it("should reject an unknown type by the name given", () => {
      assert.throws(
        () => codeFor("startOfLyne"),
        /Unknown pattern type 'startOfLyne'/
      )
    })

    it("should unpack codes to muddy's names", () => {
      assert.deepEqual(
        PATTERN_TYPE_NAMES,
        ["substring", "regex", "begin", "exact", "lua", "spacer", "color", "prompt"]
      )
    })

    // Regression: a pattern with no type failed the build. Mudlet's editor and
    // muddler both start a pattern off as a substring.
    it("should take a pattern with no type as a substring", () => {
      for(const entry of [{pattern: "x"}, {pattern: "x", type: undefined}, {pattern: "x", type: null}]) {
        const trigger = triggerWith([entry])

        assert.deepEqual(trigger.regexCodePropertyList, [PATTERN_TYPES.substring])
        assert.deepEqual(trigger.regexCodeList, ["x"])
      }
    })

    const unknownTypes = [
      "", " ", "Regex", "SUBSTRING", "regex ", " regex", "startofline",
      "exactmatch", "Colour", "sub string", "0", "1", "7", "8",
      // Names every object answers to, which are still not pattern types.
      "constructor", "toString", "valueOf", "hasOwnProperty", "__proto__",
    ]

    for(const type of unknownTypes) {
      it(`should reject the type ${JSON.stringify(type)}`, () => {
        assert.throws(() => codeFor(type), /Unknown pattern type/)
      })
    }

    // Regression: ["regex"] was reported as the unknown type 'regex', which
    // is a type, and the message named no trigger.
    for(const type of [0, 1, 6, true, false, [], ["regex"], {}]) {
      it(`should reject a type that is ${JSON.stringify(type)}, not a name`, () => {
        assert.throws(
          () => codeFor(type),
          /Trigger 'test' has a pattern whose type is not a name/
        )
      })
    }

    it("should reject one unknown type among known ones", () => {
      assert.throws(
        () => triggerWith([
          {pattern: "a", type: "regex"},
          {pattern: "b", type: "nope"},
          {pattern: "c", type: "exact"},
        ]),
        /Unknown pattern type 'nope'/
      )
    })
  })

  describe("the patterns list", () => {
    it("should take an empty list", () => {
      const trigger = triggerWith([])

      assert.deepEqual(trigger.regexCodeList, [])
      assert.deepEqual(trigger.regexCodePropertyList, [])
      assert.equal(trigger.isColorTrigger, "no")
    })

    it("should take a trigger with no patterns at all", () => {
      for(const patterns of [undefined, null]) {
        const trigger = new Trigger({name: "test", patterns})

        assert.deepEqual(trigger.regexCodeList, [])
      }
    })

    for(const patterns of ["x", 5, true, {}, {pattern: "x", type: "regex"}]) {
      it(`should reject patterns that are ${JSON.stringify(patterns)}, not a list`, () => {
        assert.throws(
          () => new Trigger({name: "Odd", patterns}),
          /Trigger 'Odd' patterns must be a list\./
        )
      })
    }

    for(const entry of [null, "x", 5, true, [], ["x", "regex"]]) {
      it(`should reject a pattern entry that is ${JSON.stringify(entry)}`, () => {
        assert.throws(
          () => new Trigger({name: "Odd", patterns: [entry]}),
          /Trigger 'Odd' patterns must each be an object/
        )
      })
    }

    it("should keep the order the patterns were given in", () => {
      const trigger = triggerWith([
        {pattern: "c", type: "exact"},
        {pattern: "a", type: "regex"},
        {pattern: "b"},
      ])

      assert.deepEqual(trigger.regexCodeList, ["c", "a", "b"])
      assert.deepEqual(trigger.regexCodePropertyList, [3, 1, 0])
    })

    it("should leave the definition it was given untouched", () => {
      const definition = {name: "test", patterns: [{pattern: "2,0", type: "color"}]}
      new Trigger(definition)

      assert.deepEqual(
        definition,
        {name: "test", patterns: [{pattern: "2,0", type: "color"}]}
      )
    })
  })

  describe("pattern text", () => {
    const textTypes = ["substring", "regex", "begin", "exact", "lua", "spacer", "color"]

    for(const type of textTypes) {
      // Regression: these failed with a message about a list of strings, which
      // named neither the trigger nor the pattern.
      it(`should reject a ${type} pattern with no text, by trigger and type`, () => {
        for(const pattern of [undefined, null, 5, 0, true, {}, ["x"]]) {
          assert.throws(
            () => new Trigger({name: "Odd", patterns: [{pattern, type}]}),
            new RegExp(`Trigger 'Odd' has a ${type} pattern with no 'pattern' text\\.`),
            JSON.stringify(pattern)
          )
        }
      })
    }

    it("should take text that is empty", () => {
      for(const type of ["substring", "regex", "begin", "exact", "lua", "spacer"])
        assert.deepEqual(triggerWith([{pattern: "", type}]).regexCodeList, [""])
    })

    it("should keep text exactly, whatever it holds", () => {
      const text = "  <b>&amp;</b> ]]> \\d+ \t\n 'q' \"q\" 2,0 ANSI_COLORS_F{2}_B{0}  "

      for(const type of ["substring", "regex", "begin", "exact", "lua", "spacer"])
        assert.deepEqual(triggerWith([{pattern: text, type}]).regexCodeList, [text])
    })
  })

  describe("prompt patterns", () => {
    // Regression: a prompt pattern had to carry an empty `pattern`, or the
    // build failed. Mudlet keeps no text for one.
    it("should need no text", () => {
      const trigger = triggerWith([{type: "prompt"}])

      assert.deepEqual(trigger.regexCodeList, [""])
      assert.deepEqual(trigger.regexCodePropertyList, [PATTERN_TYPES.prompt])
    })

    it("should drop any text it is given", () => {
      for(const pattern of ["", "anything", "2,0", 5, null, {}, ["x"]])
        assert.deepEqual(triggerWith([{pattern, type: "prompt"}]).regexCodeList, [""])
    })

    it("should not make a colour trigger of itself", () => {
      const trigger = triggerWith([{pattern: "2,0", type: "prompt"}])

      assert.equal(trigger.isColorTrigger, "no")
      assert.equal(trigger.isColorTriggerFg, "no")
    })
  })

  describe("colour patterns", () => {
    // Regression: "2,0" went into the package as typed, and Mudlet reported
    // that the trigger had no colours to match.
    const readable = [
      ["2,0", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["0,0", "ANSI_COLORS_F{000}_B{000}", "yes", "yes"],
      ["255,255", "ANSI_COLORS_F{255}_B{255}", "yes", "yes"],
      ["13,3", "ANSI_COLORS_F{013}_B{003}", "yes", "yes"],
      [" 2 , 0 ", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["2,\t0", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["002,000", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["0000002,0", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["IGNORE,3", "ANSI_COLORS_F{IGNORE}_B{003}", "no", "yes"],
      ["3,IGNORE", "ANSI_COLORS_F{003}_B{IGNORE}", "yes", "no"],
      ["ignore,3", "ANSI_COLORS_F{IGNORE}_B{003}", "no", "yes"],
      ["3,Ignore", "ANSI_COLORS_F{003}_B{IGNORE}", "yes", "no"],
      ["DEFAULT,DEFAULT", "ANSI_COLORS_F{DEFAULT}_B{DEFAULT}", "yes", "yes"],
      ["default,Default", "ANSI_COLORS_F{DEFAULT}_B{DEFAULT}", "yes", "yes"],
      ["DEFAULT,IGNORE", "ANSI_COLORS_F{DEFAULT}_B{IGNORE}", "yes", "no"],
      ["ANSI_COLORS_F{2}_B{0}", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["ANSI_COLORS_F{002}_B{000}", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["ANSI_COLORS_F{IGNORE}_B{7}", "ANSI_COLORS_F{IGNORE}_B{007}", "no", "yes"],
      ["ANSI_COLORS_F{DEFAULT}_B{IGNORE}", "ANSI_COLORS_F{DEFAULT}_B{IGNORE}", "yes", "no"],
      // The spelling Mudlet's own exports use, in its older numbering.
      ["FG6BG2", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      ["FG2BG0", "ANSI_COLORS_F{000}_B{DEFAULT}", "yes", "yes"],
      ["FG0BG-2", "ANSI_COLORS_F{DEFAULT}_B{IGNORE}", "yes", "no"],
      ["FG-2BG4", "ANSI_COLORS_F{IGNORE}_B{001}", "no", "yes"],
      ["FG-1BG16", "ANSI_COLORS_F{DEFAULT}_B{007}", "yes", "yes"],
      ["FG15BG1", "ANSI_COLORS_F{015}_B{008}", "yes", "yes"],
      ["FG17BG255", "ANSI_COLORS_F{017}_B{255}", "yes", "yes"],
      ["FG006BG002", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
      // Mudlet looks for it anywhere in the text.
      ["xFG6BG2y", "ANSI_COLORS_F{002}_B{000}", "yes", "yes"],
    ]

    for(const [typed, stored, fg, bg] of readable) {
      it(`should pack ${JSON.stringify(typed)} to ${stored}`, () => {
        const {glog, warnings} = quietGlog()
        const trigger = colourTrigger(typed, {}, glog)

        assert.deepEqual(trigger.regexCodeList, [stored])
        assert.deepEqual(trigger.regexCodePropertyList, [PATTERN_TYPES.color])
        assert.equal(trigger.isColorTrigger, "yes")
        assert.equal(trigger.isColorTriggerFg, fg)
        assert.equal(trigger.isColorTriggerBg, bg)
        assert.deepEqual(warnings(), [])
      })
    }

    it("should pack the same under muddler's spelling of the type", () => {
      const trigger = triggerWith([{pattern: "2,0", type: "colour"}])

      assert.deepEqual(trigger.regexCodeList, ["ANSI_COLORS_F{002}_B{000}"])
    })

    // Mudlet's exports number the first sixteen colours their own way, and
    // every colour after them as ANSI does (XMLimport::remapColorsToAnsiNumber).
    it("should read every number of Mudlet's older numbering", () => {
      const ansi = {
        1: 8, 2: 0, 3: 9, 4: 1, 5: 10, 6: 2, 7: 11, 8: 3,
        9: 12, 10: 4, 11: 13, 12: 5, 13: 14, 14: 6, 15: 15, 16: 7,
      }

      for(let n = 1; n <= 255; n++) {
        const expected = String(ansi[n] ?? n).padStart(3, "0")

        assert.deepEqual(
          colourTrigger(`FG${n}BG${n}`).regexCodeList,
          [`ANSI_COLORS_F{${expected}}_B{${expected}}`],
          `FG${n}`
        )
      }
    })

    it("should pack every ANSI colour number", () => {
      for(let n = 0; n <= 255; n++) {
        const padded = String(n).padStart(3, "0")

        assert.deepEqual(
          colourTrigger(`${n},${255 - n}`).regexCodeList,
          [`ANSI_COLORS_F{${padded}}_B{${String(255 - n).padStart(3, "0")}}`]
        )
      }
    })

    // None of these names a colour. Each is kept as typed, with a warning, so
    // the package still builds and the mistake is there to see.
    const unreadable = [
      "", " ", ",", "2", "2,", ",0", " , ", "2,0,1", "2,,0", "2 0", "2;0",
      "2:0", "2/0", "2-0", "red,blue", "green", "-1,0", "0,-1", "+2,0",
      "2.5,0", "2,0.0", "1e2,0", "0x10,0", "256,0", "0,256", "999,999",
      "99999999999999999999,0", "２,０", "2,0x", "x2,0", "#00ff00,#000000",
      "IGNORED,0", "DEFAULTS,0", "NONE,0", "IGNORE", "DEFAULT",
      "FG2", "BG0", "FGBG", "FG2BG", "FGxBG0", "fg6bg2", "FG6 BG2", "FG256BG0",
      "FG0BG256", "FG-3BG0", "FG0BG-3", "FG2.5BG0",
      "ANSI_COLORS_F{2}", "ANSI_COLORS_B{0}", "ANSI_COLORS_F{}_B{}",
      "ANSI_COLORS_F{2}_B{0} ", " ANSI_COLORS_F{2}_B{0}",
      "ANSI_COLORS_F{2}_B{0}x", "ANSI_COLORS_F{2},B{0}",
      "ANSI_COLORS_F{256}_B{0}", "ANSI_COLORS_F{-1}_B{0}",
      "ANSI_COLORS_F{red}_B{0}", "ANSI_COLORS_F{ignore}_B{0}",
      "ansi_colors_f{2}_b{0}", "ANSI_COLORS_F[2]_B[0]", "ANSI_COLORS_F(2)_B(0)",
      "ANSI_COLORS_F{2}_B{0},ANSI_COLORS_F{3}_B{0}",
    ]

    for(const typed of unreadable) {
      it(`should warn about ${JSON.stringify(typed)} and keep it as typed`, () => {
        const {glog, warnings} = quietGlog()
        const trigger = colourTrigger(typed, {name: "Odd"}, glog)

        assert.deepEqual(trigger.regexCodeList, [typed])
        assert.deepEqual(trigger.regexCodePropertyList, [PATTERN_TYPES.color])
        assert.equal(trigger.isColorTrigger, "yes")
        assert.equal(trigger.isColorTriggerFg, "no")
        assert.equal(trigger.isColorTriggerBg, "no")
        assert.equal(warnings().length, 1)
        assert.match(warnings()[0], /Trigger 'Odd' colour pattern/)
        assert.ok(warnings()[0].includes(`'${typed}'`), warnings()[0])
      })
    }

    it("should build an unreadable pattern without a logger to warn", () => {
      assert.doesNotThrow(() => colourTrigger("red,blue"))
      assert.deepEqual(colourTrigger("red,blue").regexCodeList, ["red,blue"])
    })

    // Mudlet rejects a colour pattern that matches neither side. It is still a
    // colour pattern, so it is packed as one, and the author is told.
    for(const typed of ["IGNORE,IGNORE", "ignore,IGNORE", "ANSI_COLORS_F{IGNORE}_B{IGNORE}"]) {
      it(`should warn that ${JSON.stringify(typed)} matches no colour`, () => {
        const {glog, warnings} = quietGlog()
        const trigger = colourTrigger(typed, {name: "Odd"}, glog)

        assert.deepEqual(trigger.regexCodeList, ["ANSI_COLORS_F{IGNORE}_B{IGNORE}"])
        assert.equal(trigger.isColorTriggerFg, "no")
        assert.equal(trigger.isColorTriggerBg, "no")
        assert.equal(warnings().length, 1)
        assert.match(warnings()[0], /Trigger 'Odd'.*ignores both/)
      })
    }

    it("should warn once for each pattern at fault", () => {
      const {glog, warnings} = quietGlog()

      triggerWith([
        {pattern: "red,blue", type: "color"},
        {pattern: "2,0", type: "color"},
        {pattern: "IGNORE,IGNORE", type: "colour"},
        {pattern: "red,blue", type: "substring"},
      ], {}, glog)

      assert.equal(warnings().length, 2)
    })

    it("should leave text that looks like a colour alone in other types", () => {
      const patterns = ["substring", "regex", "begin", "exact", "lua", "spacer"]
        .map(type => ({pattern: "2,0", type}))
      const trigger = triggerWith(patterns)

      assert.deepEqual(trigger.regexCodeList, patterns.map(() => "2,0"))
      assert.equal(trigger.isColorTrigger, "no")
      assert.equal(trigger.isColorTriggerFg, "no")
      assert.equal(trigger.isColorTriggerBg, "no")
    })

    describe("foreground and background flags", () => {
      it("should follow the last colour pattern", () => {
        const trigger = triggerWith([
          {pattern: "2,0", type: "color"},
          {pattern: "IGNORE,5", type: "color"},
          {pattern: "after", type: "substring"},
        ])

        assert.equal(trigger.isColorTriggerFg, "no")
        assert.equal(trigger.isColorTriggerBg, "yes")
      })

      it("should stay off when the last colour pattern is unreadable", () => {
        const trigger = triggerWith([
          {pattern: "2,0", type: "color"},
          {pattern: "red,blue", type: "color"},
        ])

        assert.equal(trigger.isColorTriggerFg, "no")
        assert.equal(trigger.isColorTriggerBg, "no")
      })

      it("should keep a flag the author set", () => {
        const trigger = colourTrigger("2,0", {isColorTriggerFg: "no", isColorTriggerBg: "no"})

        assert.equal(trigger.isColorTriggerFg, "no")
        assert.equal(trigger.isColorTriggerBg, "no")
      })

      it("should keep isColorTrigger when the author turned it off", () => {
        assert.equal(colourTrigger("2,0", {isColorTrigger: "no"}).isColorTrigger, "no")
      })

      it("should be read from Mudlet's own lists as well", () => {
        const trigger = new Trigger({
          name: "test",
          regexCodeList: ["plain", "ANSI_COLORS_F{IGNORE}_B{005}"],
          regexCodePropertyList: [PATTERN_TYPES.substring, PATTERN_TYPES.color],
        })

        assert.deepEqual(trigger.regexCodeList, ["plain", "ANSI_COLORS_F{IGNORE}_B{005}"])
        assert.equal(trigger.isColorTrigger, "yes")
        assert.equal(trigger.isColorTriggerFg, "no")
        assert.equal(trigger.isColorTriggerBg, "yes")
      })

      // Regression: a friendly "2,0" in Mudlet's own lists set both flags
      // and was written as typed, which Mudlet cannot match.
      it("should hold a colour in Mudlet's own lists to the same spelling", () => {
        const {glog, warnings} = quietGlog()
        const trigger = new Trigger({
          name: "test",
          regexCodeList: ["2,0", "FG6BG-2", "2,0", "red,blue"],
          regexCodePropertyList: [
            PATTERN_TYPES.color, PATTERN_TYPES.color, PATTERN_TYPES.substring,
            PATTERN_TYPES.color,
          ],
        }, glog)

        assert.deepEqual(trigger.regexCodeList, [
          "ANSI_COLORS_F{002}_B{000}", "ANSI_COLORS_F{002}_B{IGNORE}", "2,0",
          "red,blue",
        ])
        assert.equal(warnings().length, 1)
        assert.match(warnings()[0], /colour pattern 'red,blue'/)
      })

      it("should stay off for lists that hold no readable colour", () => {
        for(const text of ["2,0x", "", "FG2BG"]) {
          const trigger = new Trigger({
            name: "test",
            regexCodeList: [text],
            regexCodePropertyList: [PATTERN_TYPES.color],
          })

          assert.equal(trigger.isColorTriggerFg, "no", text)
          assert.equal(trigger.isColorTriggerBg, "no", text)
        }
      })

      it("should reject a flag that is not yes or no", () => {
        for(const flag of ["maybe", "", "YES", 1, true, null]) {
          assert.throws(
            () => colourTrigger("2,0", {isColorTriggerFg: flag}),
            /isColorTriggerFg must be 'yes' or 'no'/,
            JSON.stringify(flag)
          )
        }
      })
    })

    describe("the two spellings", () => {
      it("should write the stored spelling from either", () => {
        assert.equal(storedColorPattern("2,0"), "ANSI_COLORS_F{002}_B{000}")
        assert.equal(storedColorPattern("ANSI_COLORS_F{2}_B{0}"), "ANSI_COLORS_F{002}_B{000}")
        assert.equal(storedColorPattern("ignore,default"), "ANSI_COLORS_F{IGNORE}_B{DEFAULT}")
      })

      it("should write the friendly spelling from either", () => {
        assert.equal(friendlyColorPattern("ANSI_COLORS_F{002}_B{000}"), "2,0")
        assert.equal(friendlyColorPattern("ANSI_COLORS_F{2}_B{0}"), "2,0")
        assert.equal(friendlyColorPattern("002, 000"), "2,0")
        assert.equal(friendlyColorPattern("ANSI_COLORS_F{IGNORE}_B{DEFAULT}"), "IGNORE,DEFAULT")
        assert.equal(friendlyColorPattern("ANSI_COLORS_F{000}_B{255}"), "0,255")
      })

      it("should write either spelling from the one Mudlet exports", () => {
        assert.equal(friendlyColorPattern("FG6BG2"), "2,0")
        assert.equal(friendlyColorPattern("FG0BG-2"), "DEFAULT,IGNORE")
        assert.equal(friendlyColorPattern("FG-2BG16"), "IGNORE,7")
        assert.equal(storedColorPattern("FG6BG2"), "ANSI_COLORS_F{002}_B{000}")
      })

      it("should give nothing for text that is neither", () => {
        for(const text of ["", "2", "red,blue", "256,0", "FG2BG", "FG256BG0", "ansi_colors_f{2}_b{0}"]) {
          assert.equal(storedColorPattern(text), null, text)
          assert.equal(friendlyColorPattern(text), null, text)
        }
      })

      it("should give nothing for a value that is not text", () => {
        for(const value of [undefined, null, 20, true, {}, [], ["2", "0"], [2, 0]]) {
          assert.equal(storedColorPattern(value), null, JSON.stringify(value))
          assert.equal(friendlyColorPattern(value), null, JSON.stringify(value))
        }
      })

      it("should come back to where it started, through both", () => {
        for(const fg of ["0", "7", "42", "255", "DEFAULT", "IGNORE"]) {
          for(const bg of ["0", "9", "100", "255", "DEFAULT", "IGNORE"]) {
            const friendly = `${fg},${bg}`
            const stored = storedColorPattern(friendly)

            assert.equal(friendlyColorPattern(stored), friendly)
            assert.equal(storedColorPattern(stored), stored)
          }
        }
      })
    })
  })

  describe("highlight colours", () => {
    // Regression: a highlight with no colours came out black on black. Mudlet
    // starts every trigger off with red on yellow.
    it("should start at Mudlet's red on yellow", () => {
      const trigger = new Trigger({name: "test"})

      assert.equal(trigger.mFgColor, "#ff0000")
      assert.equal(trigger.mBgColor, "#ffff00")
      assert.equal(trigger.isColorizerTrigger, "no")
    })

    it("should use red on yellow for a highlight with no colours", () => {
      const trigger = new Trigger({name: "test", highlight: "yes"})

      assert.equal(trigger.isColorizerTrigger, "yes")
      assert.equal(trigger.mFgColor, "#ff0000")
      assert.equal(trigger.mBgColor, "#ffff00")
    })

    it("should fill in only the colour that is missing", () => {
      const fgOnly = new Trigger({name: "test", highlight: "yes", highlightFG: "#00aa7f"})
      const bgOnly = new Trigger({name: "test", highlight: "yes", highlightBG: "#aa00ff"})

      assert.deepEqual([fgOnly.mFgColor, fgOnly.mBgColor], ["#00aa7f", "#ffff00"])
      assert.deepEqual([bgOnly.mFgColor, bgOnly.mBgColor], ["#ff0000", "#aa00ff"])
    })

    it("should keep the colours it is given", () => {
      const trigger = new Trigger({
        name: "test", highlight: "yes", highlightFG: "#00AA7F", highlightBG: "transparent",
      })

      assert.equal(trigger.mFgColor, "#00AA7F")
      assert.equal(trigger.mBgColor, "transparent")
    })

    it("should keep colours given without a highlight", () => {
      const trigger = new Trigger({name: "test", highlightFG: "#123456", highlightBG: "#654321"})

      assert.equal(trigger.isColorizerTrigger, "no")
      assert.deepEqual([trigger.mFgColor, trigger.mBgColor], ["#123456", "#654321"])
    })

    it("should not touch the colour a colour pattern matches", () => {
      const trigger = colourTrigger("2,0")

      assert.equal(trigger.colorTriggerFgColor, "#000000")
      assert.equal(trigger.colorTriggerBgColor, "#000000")
    })

    // Regression: `--add trigger` writes both highlight colours as "", and
    // the build refused the trigger it had just made.
    for(const empty of ["", null, undefined]) {
      it(`should take the highlight colour ${JSON.stringify(empty)} as not set`, () => {
        for(const highlight of ["yes", "no"]) {
          const trigger = new Trigger({
            name: "test", highlight, highlightFG: empty, highlightBG: empty,
          })

          assert.equal(trigger.mFgColor, "#ff0000")
          assert.equal(trigger.mBgColor, "#ffff00")
        }
      })

      it(`should take Mudlet's own colour settings as not set when ${JSON.stringify(empty)}`, () => {
        const trigger = new Trigger({
          name: "test", mFgColor: empty, mBgColor: empty,
          colorTriggerFgColor: empty, colorTriggerBgColor: empty,
        })

        assert.equal(trigger.mFgColor, "#ff0000")
        assert.equal(trigger.mBgColor, "#ffff00")
        assert.equal(trigger.colorTriggerFgColor, "#000000")
        assert.equal(trigger.colorTriggerBgColor, "#000000")
      })
    }

    it("should keep one colour that is set beside one that is empty", () => {
      const trigger = new Trigger({
        name: "test", highlight: "yes", highlightFG: "#00ff00", highlightBG: "",
      })

      assert.equal(trigger.mFgColor, "#00ff00")
      assert.equal(trigger.mBgColor, "#ffff00")
    })

    it("should not let an empty friendly colour hide Mudlet's own setting", () => {
      const trigger = new Trigger({
        name: "test", highlightFG: "", mFgColor: "#0000ff",
      })

      assert.equal(trigger.mFgColor, "#0000ff")
    })

    const badColours = [
      " ", "red", "#fff", "#ff00", "#ff00000", "ff0000", "#gggggg",
      "# ff0000", "#ff0000 ", " #ff0000", "rgb(255,0,0)", "Transparent",
      "TRANSPARENT", "none", 0, 255, 0xff0000, true, false, [], {}, [""],
    ]

    for(const colour of badColours) {
      it(`should reject the highlight colour ${JSON.stringify(colour)}`, () => {
        assert.throws(
          () => new Trigger({name: "test", highlight: "yes", highlightFG: colour}),
          /mFgColor must be hex color or 'transparent'/
        )
        assert.throws(
          () => new Trigger({name: "test", highlight: "yes", highlightBG: colour}),
          /mBgColor must be hex color or 'transparent'/
        )
      })
    }
  })
})
