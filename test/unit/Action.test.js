import {describe, it, mock} from "node:test"
import assert from "node:assert/strict"

import Action, {choiceWord, DEFAULTS, defaultsFor} from "../../src/modules/Action.js"

/**
 * Builds a button from the given fields.
 *
 * @param {object} [fields] - Button fields besides the name.
 * @returns {Action} The button.
 */
function button(fields={}) {
  return new Action({name: "B", ...fields})
}

/**
 * Builds a button and returns its XML.
 *
 * @param {object} [fields] - Button fields besides the name.
 * @returns {string} The XML Mudlet will read.
 */
function xmlOf(fields={}) {
  return button(fields).toXMLFragment().end({prettyPrint: true})
}

/**
 * Shows a value in a test's name, whatever it is.
 *
 * @param {unknown} value - The value.
 * @returns {string} A readable form of it.
 */
function shown(value) {
  return typeof value === "number" || value === undefined
    ? String(value)
    : JSON.stringify(value)
}

/** Values that are never a setting of any kind. */
const NONSENSE = [true, false, [], [0], ["top"], {}, {value: 0}]

describe("Action (a button)", () => {
  describe("what Mudlet assumes", () => {
    // These are what a TAction holds before a package sets anything. A button
    // that leaves a setting out must build to the same.
    it("should start every setting where Mudlet does", () => {
      assert.deepEqual({...DEFAULTS}, {
        isPushButton: "no",
        isFlatButton: "no",
        useCustomLayout: "no",
        css: "",
        commandButtonUp: "",
        commandButtonDown: "",
        icon: "",
        orientation: 0,
        location: 0,
        buttonRotation: 0,
        mButtonState: 1,
        posX: 0,
        posY: 0,
        sizeX: 0,
        sizeY: 0,
        buttonColumn: 1,
        buttonFillerOffset: 0,
      })
    })

    it("should build a bare toolbar with every default", () => {
      const bare = new Action({name: "Bar", isFolder: "yes"})

      for(const [field, value] of Object.entries(DEFAULTS))
        assert.equal(bare[field], value, field)
    })

    // A button differs in orientation alone: vertical, as Mudlet's editor
    // starts one off and as muddler writes one.
    it("should build a bare button with every default but orientation", () => {
      const bare = button()

      for(const [field, value] of Object.entries(DEFAULTS))
        assert.equal(bare[field], field === "orientation" ? 1 : value, field)
    })

    it("should give the defaults for a button and for a folder", () => {
      assert.equal(defaultsFor(true), DEFAULTS)
      assert.deepEqual(defaultsFor(false), {...DEFAULTS, orientation: 1})
      assert.ok(Object.isFrozen(defaultsFor(false)))
    })

    it("should start a menu and a toolbar off horizontal", () => {
      for(const isFolder of ["yes"])
        assert.equal(new Action({name: "M", isFolder}).orientation, 0)

      assert.equal(new Action({name: "B", isFolder: "no"}).orientation, 1)
      assert.equal(new Action({name: "B"}).orientation, 1)
    })

    it("should keep an orientation a button was given", () => {
      assert.equal(button({orientation: 0}).orientation, 0)
      assert.equal(button({orientation: "0"}).orientation, 0)
      assert.equal(button({orientation: "horizontal"}).orientation, 0)
      assert.equal(new Action({name: "Bar", isFolder: "yes", orientation: "vertical"}).orientation, 1)
    })

    it("should take a setting left empty or null as left out", () => {
      for(const blank of ["", null, undefined]) {
        const made = button({
          orientation: blank, location: blank, buttonRotation: blank,
          mButtonState: blank, posX: blank, sizeY: blank, buttonColumn: blank,
          buttonFillerOffset: blank,
        })

        assert.equal(made.orientation, 1)
        assert.equal(made.location, 0)
        assert.equal(made.buttonRotation, 0)
        assert.equal(made.mButtonState, 1)
        assert.equal(made.posX, 0)
        assert.equal(made.sizeY, 0)
        assert.equal(made.buttonColumn, 1)
        assert.equal(made.buttonFillerOffset, 0)
      }
    })

    it("should take a flag or text left null as left out", () => {
      const made = button({isPushButton: null, css: null, icon: undefined})

      assert.equal(made.isPushButton, "no")
      assert.equal(made.css, "")
      assert.equal(made.icon, "")
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(DEFAULTS))
    })
  })

  describe("settings with a word for each number", () => {
    const choices = {
      orientation: {
        words: {horizontal: 0, vertical: 1},
        numbers: [0, 1],
        wrong: [2, -1, 3, 90, "2", "across", "down", "h", "v", "top"],
      },
      location: {
        words: {top: 0, left: 2, right: 3, floating: 4},
        numbers: [0, 1, 2, 3, 4],
        wrong: [5, -1, 99, "5", "bottom", "float", "docked", "centre", "none"],
      },
      buttonRotation: {
        words: {none: 0, left: 1, right: 2},
        numbers: [0, 1, 2],
        wrong: [3, -1, 90, 180, 270, "90", "top", "clockwise", "no rotation"],
      },
      mButtonState: {
        words: {up: 1, down: 2},
        numbers: [1, 2],
        wrong: [0, 3, -1, "0", "pressed", "checked", "on", "off", "yes", "no"],
      },
    }

    for(const [field, {words, numbers, wrong}] of Object.entries(choices)) {
      describe(field, () => {
        for(const [word, number] of Object.entries(words)) {
          it(`should read "${word}" as ${number}`, () => {
            assert.equal(button({[field]: word})[field], number)
          })
        }

        for(const number of numbers) {
          it(`should take the number ${number}, or it in a string`, () => {
            assert.equal(button({[field]: number})[field], number)
            assert.equal(button({[field]: String(number)})[field], number)
          })
        }

        const message = new RegExp(`Button 'B' ${field} must be one of "`)

        for(const value of wrong) {
          it(`should reject ${shown(value)}`, () => {
            assert.throws(() => button({[field]: value}), message)
          })
        }

        // A word is its own spelling, as a pattern type is.
        for(const word of Object.keys(words)) {
          const variants = [
            word.toUpperCase(), word[0].toUpperCase() + word.slice(1),
            ` ${word}`, `${word} `,
          ]

          for(const variant of variants) {
            it(`should reject ${shown(variant)}, which is not "${word}"`, () => {
              assert.throws(() => button({[field]: variant}), message)
            })
          }
        }

        const notNumbers = [
          1.5, "1.5", "1e0", "0x1", "0b1", "+1", " 1", "1 ", "１", NaN,
          Infinity, -Infinity, 2 ** 60,
          // Names every object answers to, which are still not words.
          "constructor", "toString", "valueOf", "hasOwnProperty", "__proto__",
          ...NONSENSE,
        ]

        for(const value of notNumbers) {
          it(`should reject ${shown(value)}, which is neither word nor number`, () => {
            assert.throws(() => button({[field]: value}), message)
          })
        }

        it("should say which words and numbers it takes", () => {
          const listed = Object.keys(words).map(w => `"${w}"`).join(", ")

          assert.throws(
            () => button({[field]: "nope"}),
            {message: new RegExp(
              `${field} must be one of ${listed}, or a number from `+
              `${numbers.join(", ")}\\.`
            )}
          )
        })
      })
    }

    it("should name the button at fault", () => {
      assert.throws(
        () => new Action({name: "Heal", location: "bottom"}),
        /Button 'Heal' location must be one of/
      )
    })

    // Mudlet stopped offering the bottom edge and reads 1 as the top, but its
    // editor still starts a button off with it. A package that carries it
    // must come through a rebuild unchanged.
    it("should keep the location 1 that Mudlet's editor writes", () => {
      assert.match(xmlOf({location: 1}), /<location>1<\/location>/)
    })
  })

  describe("settings that are whole numbers", () => {
    const ranges = {
      posX: {good: [0, 1, -1, 1920, -1920, "40", "-40", "007"], bad: []},
      posY: {good: [0, 1, -1, 1080, -1080, "40", "-40"], bad: []},
      sizeX: {good: [0, 1, 300, "300", "007"], bad: [-1, "-1", -300]},
      sizeY: {good: [0, 1, 300, "300"], bad: [-1, "-1", -300]},
      buttonColumn: {
        good: [0, 1, 2, 99, "0", "99", "03"],
        bad: [-1, "-1", 100, "100", 1000, 2 ** 31],
      },
      buttonFillerOffset: {
        good: [0, 1, 98, "0", "98"],
        bad: [-1, "-1", 99, "99", 1000],
      },
    }

    const never = [
      1.5, -1.5, "1.5", "1,5", "1e1", "0x10", "0b1", "+1", "--1", "-", "1-",
      " 1", "1 ", " ", "one", "１２", "1px", NaN, Infinity, -Infinity, 2 ** 60,
      -(2 ** 60), "99999999999999999999", ...NONSENSE,
    ]

    for(const [field, {good, bad}] of Object.entries(ranges)) {
      describe(field, () => {
        for(const value of good) {
          it(`should take ${shown(value)}`, () => {
            assert.equal(button({[field]: value})[field], Number(value))
          })
        }

        const message = new RegExp(`Button 'B' ${field} must be a whole number`)

        for(const value of [...bad, ...never]) {
          it(`should reject ${shown(value)}`, () => {
            assert.throws(() => button({[field]: value}), message)
          })
        }
      })
    }

    it("should say what range a setting has", () => {
      assert.throws(
        () => button({buttonColumn: 100}),
        /buttonColumn must be a whole number from 0 to 99\./
      )
      assert.throws(
        () => button({buttonFillerOffset: 99}),
        /buttonFillerOffset must be a whole number from 0 to 98\./
      )
      assert.throws(
        () => button({sizeX: -1}),
        /sizeX must be a whole number of 0 or more\./
      )
      assert.throws(
        () => button({posX: "left"}),
        /posX must be a whole number\./
      )
    })

    it("should write a number given in a string as the number", () => {
      const xml = xmlOf({posX: "0040", sizeX: "007", buttonColumn: "03"})

      assert.match(xml, /<posX>40<\/posX>/)
      assert.match(xml, /<sizeX>7<\/sizeX>/)
      assert.match(xml, /<buttonColumn>3<\/buttonColumn>/)
    })
  })

  describe("flags", () => {
    for(const field of ["isPushButton", "isFlatButton", "useCustomLayout"]) {
      it(`should take yes and no for ${field}`, () => {
        assert.equal(button({[field]: "yes"})[field], "yes")
        assert.equal(button({[field]: "no"})[field], "no")
      })

      const wrong = [
        "", "YES", "Yes", "y", "n", "true", "false", "1", "0", " yes", "yes ",
        1, 0, true, false, [], ["yes"], {},
      ]

      for(const value of wrong) {
        it(`should reject ${field}: ${shown(value)}`, () => {
          assert.throws(
            () => button({[field]: value}),
            new RegExp(`Button 'B' ${field} must be 'yes' or 'no'\\.`)
          )
        })
      }
    }
  })

  describe("muddler's shorter names for the flags", () => {
    const names = [
      ["pushdown", "isPushButton"],
      ["flat", "isFlatButton"],
      ["customLayout", "useCustomLayout"],
    ]

    for(const [short, field] of names) {
      it(`should take ${short} for ${field}`, () => {
        assert.equal(button({[short]: "yes"})[field], "yes")
        assert.equal(button({[short]: "no"})[field], "no")
      })

      it(`should take ${short} on a toolbar and a menu too`, () => {
        assert.equal(new Action({name: "Bar", isFolder: "yes", [short]: "yes"})[field], "yes")
      })

      // As in muddler, either name turns the setting on.
      it(`should take a yes from either ${short} or ${field}`, () => {
        assert.equal(button({[short]: "yes", [field]: "no"})[field], "yes")
        assert.equal(button({[short]: "no", [field]: "yes"})[field], "yes")
        assert.equal(button({[short]: "yes", [field]: "yes"})[field], "yes")
        assert.equal(button({[short]: "no", [field]: "no"})[field], "no")
      })

      it(`should take ${short} left null as left out`, () => {
        assert.equal(button({[short]: null})[field], "no")
        assert.equal(button({[short]: undefined, [field]: "yes"})[field], "yes")
        assert.equal(button({[short]: "yes", [field]: null})[field], "yes")
      })

      it(`should leave the other two alone when ${short} is set`, () => {
        const made = button({[short]: "yes"})

        for(const [, other] of names.filter(([name]) => name !== short))
          assert.equal(made[other], "no")
      })

      it(`should write ${short} into the package under ${field}`, () => {
        const xml = button({[short]: "yes"}).toXMLFragment().end()

        assert.match(xml, new RegExp(`${field}="yes"`))
        assert.doesNotMatch(xml, new RegExp(`${short}=|<${short}>`))
      })

      const wrong = [
        "", "YES", "Yes", "y", "true", "1", " yes", 1, 0, true, false, [],
        ["yes"], {},
      ]

      for(const value of wrong) {
        it(`should reject ${short}: ${shown(value)}`, () => {
          assert.throws(
            () => button({[short]: value}),
            new RegExp(`Button 'B' ${short} must be 'yes' or 'no'\\.`)
          )
        })
      }

      it(`should reject a wrong ${short} even beside a right ${field}`, () => {
        assert.throws(
          () => button({[short]: "maybe", [field]: "yes"}),
          new RegExp(`Button 'B' ${short} must be 'yes' or 'no'\\.`)
        )
        assert.throws(
          () => button({[short]: "yes", [field]: "maybe"}),
          new RegExp(`Button 'B' ${field} must be 'yes' or 'no'\\.`)
        )
      })
    }

    it("should not take other spellings of the three", () => {
      const made = button({pushDown: "yes", Flat: "yes", customlayout: "yes", push: "yes"})

      assert.equal(made.isPushButton, "no")
      assert.equal(made.isFlatButton, "no")
      assert.equal(made.useCustomLayout, "no")
    })
  })

  describe("text settings", () => {
    const fields = ["css", "commandButtonUp", "commandButtonDown", "icon"]

    for(const field of fields) {
      it(`should keep ${field} exactly, whatever it holds`, () => {
        const text = "  <b>&amp;</b> ]]> \\d+ \t\n 'q' \"q\" ünïcödé  "

        assert.equal(button({[field]: text})[field], text)
      })

      for(const value of [0, 5, true, false, [], ["look"], {}]) {
        it(`should reject ${field}: ${shown(value)}`, () => {
          assert.throws(
            () => button({[field]: value}),
            new RegExp(`Button 'B' ${field} must be text\\.`)
          )
        })
      }
    }
  })

  describe("what every item takes", () => {
    it("should need a name that is text", () => {
      for(const name of [undefined, null, 5, true, [], {}])
        assert.throws(() => new Action({name}), shown(name))
    })

    it("should reject isFolder and isActive that are not yes or no", () => {
      assert.throws(() => button({isFolder: "maybe"}), /isFolder must be/)
      assert.throws(() => button({isActive: 1}), /isActive must be/)
    })

    it("should ignore settings it does not know", () => {
      const made = button({buttonColor: "#ff0000", colour: "red", keys: "f1"})

      assert.equal("buttonColor" in made.toJSON(), false)
      assert.doesNotMatch(
        made.toXMLFragment().end(), /buttonColor|colour|keys/
      )
    })

    it("should leave the definition it was given untouched", () => {
      const definition = {name: "B", location: "left", posX: "40"}
      new Action(definition)

      assert.deepEqual(definition, {name: "B", location: "left", posX: "40"})
    })
  })

  describe("the XML Mudlet reads", () => {
    it("should call a button an Action", () => {
      assert.match(xmlOf(), /^<Action /)
      assert.doesNotMatch(xmlOf(), /<\/?Button/)
    })

    it("should call a folder an ActionGroup", () => {
      assert.match(xmlOf({isFolder: "yes"}), /^<ActionGroup /)
    })

    it("should write the five attributes Mudlet reads", () => {
      const xml = xmlOf({isPushButton: "yes", isActive: "no"})

      assert.match(
        xml,
        /^<Action isActive="no" isFolder="no" isPushButton="yes" isFlatButton="no" useCustomLayout="no">/
      )
    })

    it("should write every element, in the order Mudlet writes them", () => {
      const elements = [...xmlOf().matchAll(/^ {2}<(\w+)/gm)].map(m => m[1])

      assert.deepEqual(elements, [
        "name", "script", "packageName", "css", "commandButtonUp",
        "commandButtonDown", "icon", "orientation", "location", "posX",
        "posY", "mButtonState", "sizeX", "sizeY", "buttonColumn",
        "buttonFillerOffset", "buttonRotation",
      ])
    })

    // Mudlet clamps the filler offset against the column count as it reads,
    // so the column count has to come first.
    it("should write the column count before the filler offset", () => {
      const xml = xmlOf({buttonColumn: 4, buttonFillerOffset: 3})

      assert.ok(xml.indexOf("<buttonColumn>4") < xml.indexOf("<buttonFillerOffset>3"))
    })

    it("should write words as the numbers Mudlet stores", () => {
      const xml = xmlOf({
        orientation: "vertical", location: "floating", buttonRotation: "right",
        mButtonState: "down",
      })

      assert.match(xml, /<orientation>1<\/orientation>/)
      assert.match(xml, /<location>4<\/location>/)
      assert.match(xml, /<buttonRotation>2<\/buttonRotation>/)
      assert.match(xml, /<mButtonState>2<\/mButtonState>/)
    })

    it("should escape text that would break the XML", () => {
      const xml = xmlOf({commandButtonDown: "say <hi> & \"bye\"", css: "a > b {}"})

      assert.match(xml, /<commandButtonDown>say &lt;hi&gt; &amp; "bye"<\/commandButtonDown>/)
      assert.match(xml, /<css>a &gt; b \{\}<\/css>/)
    })

    it("should nest a toolbar's menu and buttons inside it", () => {
      const toolbar = new Action({name: "Bar", isFolder: "yes"})
      const menu = new Action({name: "Menu", isFolder: "yes"})

      toolbar.addChild(new Action({name: "One"}))
      toolbar.addChild(menu)
      menu.addChild(new Action({name: "Two"}))

      const xml = toolbar.toXMLFragment().end({prettyPrint: true})
      const names = [...xml.matchAll(/^( *)<name>(\w+)/gm)].map(m => [m[1].length, m[2]])

      assert.deepEqual(names, [[2, "Bar"], [4, "One"], [4, "Menu"], [6, "Two"]])
      assert.match(xml, /^<ActionGroup [^>]+>[\s\S]*<ActionGroup [^>]+>[\s\S]*<\/ActionGroup>\s*<\/ActionGroup>$/)
    })
  })

  describe("a button with no toolbar", () => {
    // Mudlet draws each top-level folder as a toolbar of what is inside it. A
    // button at the top level has nowhere to be drawn.
    it("should be warned about, by name", () => {
      const warn = mock.fn()

      Action.checkTopLevel(
        [new Action({name: "Loose"}), new Action({name: "Bar", isFolder: "yes"})],
        {warn}
      )

      assert.equal(warn.mock.calls.length, 1)
      assert.match(String(warn.mock.calls[0].arguments[0]), /Button 'Loose' is not inside a toolbar/)
    })

    it("should warn once for each", () => {
      const warn = mock.fn()

      Action.checkTopLevel(
        [new Action({name: "A"}), new Action({name: "B"}), new Action({name: "C"})],
        {warn}
      )

      assert.equal(warn.mock.calls.length, 3)
    })

    it("should say nothing about toolbars, or about nothing", () => {
      const warn = mock.fn()

      Action.checkTopLevel([new Action({name: "Bar", isFolder: "yes"})], {warn})
      Action.checkTopLevel([], {warn})

      assert.equal(warn.mock.calls.length, 0)
    })

    it("should not look inside a toolbar", () => {
      const warn = mock.fn()
      const toolbar = new Action({name: "Bar", isFolder: "yes"})

      toolbar.addChild(new Action({name: "Inside"}))
      Action.checkTopLevel([toolbar], {warn})

      assert.equal(warn.mock.calls.length, 0)
    })

    it("should not need a logger", () => {
      assert.doesNotThrow(() => Action.checkTopLevel([new Action({name: "Loose"})]))
    })
  })

  describe("choiceWord", () => {
    it("should give the word for a number that has one", () => {
      assert.equal(choiceWord("location", 2), "left")
      assert.equal(choiceWord("location", 4), "floating")
      assert.equal(choiceWord("orientation", 1), "vertical")
      assert.equal(choiceWord("buttonRotation", 2), "right")
      assert.equal(choiceWord("mButtonState", 2), "down")
    })

    it("should give the number back where it has no word", () => {
      assert.equal(choiceWord("location", 1), 1)
      assert.equal(choiceWord("location", 9), 9)
      assert.equal(choiceWord("orientation", -1), -1)
    })

    it("should give the number back for a setting that has no words", () => {
      assert.equal(choiceWord("posX", 2), 2)
      assert.equal(choiceWord("nope", 2), 2)
      assert.equal(choiceWord("constructor", 2), 2)
      assert.equal(choiceWord("__proto__", 2), 2)
    })

    it("should give back a word the build reads as the same number", () => {
      for(const field of ["orientation", "location", "buttonRotation", "mButtonState"]) {
        for(const number of [0, 1, 2, 3, 4]) {
          const word = choiceWord(field, number)

          if(typeof word === "string")
            assert.equal(button({[field]: word})[field], number, `${field} ${word}`)
        }
      }
    })
  })
})
