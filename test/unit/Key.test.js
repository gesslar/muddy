import {describe, it, mock} from "node:test"
import assert from "node:assert/strict"
import {Glog} from "@gesslar/toolkit"

import Key from "../../src/modules/Key.js"
import {KEY_CODES, KEY_MODIFIERS, KEY_UNKNOWN} from "../../src/modules/KeyCode.js"

const {SHIFT, CTRL, ALT, KEYPAD} = KEY_MODIFIERS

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
 * Builds a key binding and returns the codes it was packed to, with any
 * warnings it raised.
 *
 * @param {object} fields - Key fields besides the name.
 * @returns {{keyCode: number, keyModifier: number, warnings: Array<string>}}
 */
function bind(fields) {
  const {glog, warnings} = quietGlog()
  const key = new Key({name: "K", ...fields}, glog)

  return {keyCode: key.keyCode, keyModifier: key.keyModifier, warnings: warnings()}
}

describe("Key", () => {
  describe("muddler's key names", () => {
    // Regression: caps, num and scroll were unknown, and the binding was built
    // with no key at all.
    const names = [
      ["caps", KEY_CODES.CapsLock],
      ["num", KEY_CODES.NumLock],
      ["scroll", KEY_CODES.ScrollLock],
      ["CAPS", KEY_CODES.CapsLock],
      ["Num", KEY_CODES.NumLock],
      ["capslock", KEY_CODES.CapsLock],
      ["numlock", KEY_CODES.NumLock],
      ["scrolllock", KEY_CODES.ScrollLock],
    ]

    for(const [name, code] of names) {
      it(`should bind ${name}`, () => {
        assert.deepEqual(bind({keys: name}), {keyCode: code, keyModifier: 0, warnings: []})
      })
    }

    it("should take them with modifiers", () => {
      assert.deepEqual(
        bind({keys: "ctrl+shift+caps"}),
        {keyCode: KEY_CODES.CapsLock, keyModifier: CTRL | SHIFT, warnings: []}
      )
    })

    it("should not take a near miss for one", () => {
      for(const keys of ["cap", "capz", "nums", "scrol", "caps lock", "num_lock"]) {
        const bound = bind({keys})

        assert.equal(bound.keyCode, 0, keys)
        assert.ok(bound.warnings.some(w => /unknown key token/.test(w)), keys)
      }
    })
  })

  describe("muddler's ctl modifier", () => {
    // Regression: ctl was read as a key nobody knew, not as Ctrl.
    it("should mean the same as ctrl", () => {
      assert.deepEqual(bind({keys: "ctl+g"}), bind({keys: "ctrl+g"}))
      assert.deepEqual(
        bind({keys: "ctl+g"}),
        {keyCode: KEY_CODES.G, keyModifier: CTRL, warnings: []}
      )
    })

    it("should be read in any case, and anywhere in the chord", () => {
      for(const keys of ["CTL+g", "Ctl+G", "shift+ctl+g", "ctl+shift+g", " ctl + shift + g "]) {
        const bound = bind({keys})

        assert.equal(bound.keyCode, KEY_CODES.G, keys)
        assert.equal(bound.keyModifier & CTRL, CTRL, keys)
        assert.deepEqual(bound.warnings, [], keys)
      }
    })

    it("should set the bit once when it is named twice", () => {
      assert.equal(bind({keys: "ctl+ctrl+control+g"}).keyModifier, CTRL)
    })

    it("should warn when it has no key to modify", () => {
      const bound = bind({keys: "ctl"})

      assert.equal(bound.keyCode, 0)
      assert.equal(bound.keyModifier, CTRL)
      assert.match(bound.warnings[0], /modifiers but no key/)
    })

    it("should not take a near miss for it", () => {
      for(const keys of ["ct+g", "ctll+g", "cntrl+g"]) {
        const bound = bind({keys})

        assert.equal(bound.keyModifier, 0, keys)
        assert.ok(bound.warnings.some(w => /unknown key token/.test(w)), keys)
      }
    })
  })

  describe("codes given outright", () => {
    // Regression: keyCode and keyModifier were ignored, so a key with no name
    // could not be bound at all.
    it("should bind a key by its code, with no chord", () => {
      assert.deepEqual(
        bind({keyCode: 0x01234567, keyModifier: CTRL}),
        {keyCode: 0x01234567, keyModifier: CTRL, warnings: []}
      )
    })

    it("should take the codes as strings of digits", () => {
      assert.deepEqual(
        bind({keyCode: "71", keyModifier: String(CTRL | ALT)}),
        {keyCode: 71, keyModifier: CTRL | ALT, warnings: []}
      )
    })

    it("should read leading zeros as the number they pad", () => {
      assert.equal(bind({keyCode: "0071"}).keyCode, 71)
    })

    it("should take no modifier when only the key code is given", () => {
      assert.deepEqual(
        bind({keyCode: 71}),
        {keyCode: 71, keyModifier: 0, warnings: []}
      )
    })

    it("should use a key code over the key the chord names", () => {
      assert.deepEqual(
        bind({keys: "ctrl+g", keyCode: 72}),
        {keyCode: 72, keyModifier: CTRL, warnings: []}
      )
    })

    it("should use a modifier code over the modifiers the chord names", () => {
      assert.deepEqual(
        bind({keys: "ctrl+g", keyModifier: SHIFT | KEYPAD}),
        {keyCode: KEY_CODES.G, keyModifier: SHIFT | KEYPAD, warnings: []}
      )
    })

    it("should take a zero as a code, not as nothing", () => {
      const bound = bind({keys: "ctrl+g", keyCode: 0, keyModifier: 0})

      assert.deepEqual([bound.keyCode, bound.keyModifier], [0, 0])
      assert.equal(bind({keys: "ctrl+g", keyCode: "0"}).keyCode, 0)
    })

    // Regression: a code that is no key at all built without a word, where a
    // binding with no chord had always been warned about.
    for(const keyCode of [0, "0", KEY_UNKNOWN, String(KEY_UNKNOWN)]) {
      it(`should warn that the key code ${JSON.stringify(keyCode)} is no key`, () => {
        const bound = bind({keyCode})

        assert.equal(bound.warnings.length, 1)
        assert.match(bound.warnings[0], /Key 'K' keyCode \d+ is no key/)
      })
    }

    it("should not warn about a modifier of zero", () => {
      assert.deepEqual(bind({keyCode: 71, keyModifier: 0}).warnings, [])
    })

    // Mudlet takes a key code past Qt's last one for no key, and reads both
    // numbers as 32-bit integers.
    it("should take each code at its limit", () => {
      assert.equal(bind({keyCode: KEY_UNKNOWN - 1}).keyCode, KEY_UNKNOWN - 1)
      assert.equal(bind({keyCode: 71, keyModifier: 0x7fffffff}).keyModifier, 0x7fffffff)
    })

    const tooBig = [
      ["keyCode", KEY_UNKNOWN + 1], ["keyCode", String(KEY_UNKNOWN + 1)],
      ["keyCode", 0x7fffffff], ["keyCode", 2 ** 32], ["keyCode", 1099511627776],
      ["keyModifier", 0x80000000], ["keyModifier", String(0x80000000)],
      ["keyModifier", 2 ** 32], ["keyModifier", 2 ** 40],
    ]

    for(const [field, value] of tooBig) {
      it(`should reject ${field}: ${JSON.stringify(value)}, which is past its limit`, () => {
        assert.throws(
          () => bind({keys: "g", [field]: value}),
          new RegExp(`Key 'K' ${field} must be a whole number from 0 to \\d+`)
        )
      })
    }

    it("should fall back to the chord for a code left empty or null", () => {
      for(const blank of ["", null, undefined]) {
        assert.deepEqual(
          bind({keys: "ctrl+g", keyCode: blank, keyModifier: blank}),
          {keyCode: KEY_CODES.G, keyModifier: CTRL, warnings: []}
        )
      }
    })

    it("should still warn about a chord it cannot read", () => {
      const bound = bind({keys: "ctrl+nosuchkey", keyCode: 71})

      assert.equal(bound.keyCode, 71)
      assert.equal(bound.keyModifier, CTRL)
      assert.match(bound.warnings[0], /unknown key token 'nosuchkey'/)
    })

    it("should warn that a modifier code alone binds no key", () => {
      const bound = bind({keyModifier: CTRL})

      assert.equal(bound.keyCode, 0)
      assert.equal(bound.keyModifier, CTRL)
      assert.match(bound.warnings[0], /no 'keys' chord/)
    })

    it("should keep the chord as written beside the codes", () => {
      const {glog} = quietGlog()
      const key = new Key({name: "K", keys: "ctrl+g", keyCode: 72}, glog)

      assert.equal(key.keys, "ctrl+g")
    })

    const badCodes = [
      -1, "-1", "+71", 1.5, "1.5", "1,5", "abc", "1e1", "0x41", "0b1",
      " 71", "71 ", " ", "G", "ctrl", "７１", true, false, [71], ["71"],
      {}, {code: 71}, NaN, Infinity, -Infinity, 2 ** 60,
    ]

    for(const field of ["keyCode", "keyModifier"]) {
      const message = new RegExp(`Key 'K' ${field} must be a whole number`)

      for(const value of badCodes) {
        const shown = typeof value === "number" ? String(value) : JSON.stringify(value)

        it(`should reject ${field}: ${shown}`, () => {
          assert.throws(() => bind({keys: "ctrl+g", [field]: value}), message)
        })
      }
    }

    it("should name the binding and the code at fault", () => {
      const {glog} = quietGlog()

      assert.throws(
        () => new Key({name: "Clear screen", keyCode: "f5"}, glog),
        /Key 'Clear screen' keyCode must be a whole number/
      )
    })
  })

  describe("folders", () => {
    it("should keep Mudlet's unbound code for a folder with no key", () => {
      assert.deepEqual(
        bind({isFolder: "yes"}),
        {keyCode: KEY_UNKNOWN, keyModifier: 0, warnings: []}
      )
    })

    it("should not warn about a folder whose code is no key", () => {
      assert.deepEqual(bind({isFolder: "yes", keyCode: KEY_UNKNOWN}).warnings, [])
      assert.deepEqual(bind({isFolder: "yes", keyCode: 0}).warnings, [])
    })

    it("should take codes given outright on a folder", () => {
      assert.deepEqual(
        bind({isFolder: "yes", keyCode: 71, keyModifier: CTRL}),
        {keyCode: 71, keyModifier: CTRL, warnings: []}
      )
    })

    it("should reject a bad code on a folder as well", () => {
      assert.throws(() => bind({isFolder: "yes", keyCode: "nope"}), /keyCode must be a whole number/)
    })
  })

  describe("what did not change", () => {
    it("should bind a capital letter as the key, without shift", () => {
      assert.deepEqual(
        bind({keys: "K"}),
        {keyCode: KEY_CODES.K, keyModifier: 0, warnings: []}
      )
    })

    // Keyboards differ from country to country, so a symbol is bound with the
    // modifiers the author wrote and no others. muddler adds shift here, as a
    // US keyboard would need.
    it("should bind a symbol with only the modifiers written", () => {
      const {SHIFT, CTRL} = KEY_MODIFIERS
      const cases = [
        ["!", 0x21, 0],
        ["shift+!", 0x21, SHIFT],
        ["shift+1", KEY_CODES["1"], SHIFT],
        ["?", 0x3f, 0],
        ["ctrl+@", 0x40, CTRL],
        ["ctrl+shift+@", 0x40, CTRL | SHIFT],
      ]

      for(const [keys, keyCode, keyModifier] of cases)
        assert.deepEqual(bind({keys}), {keyCode, keyModifier, warnings: []}, keys)
    })

    it("should warn about a binding with no chord and no code", () => {
      const bound = bind({})

      assert.deepEqual([bound.keyCode, bound.keyModifier], [0, 0])
      assert.match(bound.warnings[0], /no 'keys' chord/)
    })

    it("should still require a Glog", () => {
      assert.throws(() => new Key({name: "K", keys: "g"}), /Glog/)
    })

    it("should reject a chord that is not text", () => {
      const {glog} = quietGlog()

      for(const keys of [5, true, ["ctrl", "g"], {}, null])
        assert.throws(() => new Key({name: "K", keys}, glog), JSON.stringify(keys))
    })
  })
})
