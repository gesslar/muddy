import {describe, it} from "node:test"
import assert from "node:assert/strict"

import Mfile from "../../src/modules/Mfile.js"

describe("Mfile", () => {
  describe("dependencyNames", () => {
    const readable = [
      ["One", ["One"]],
      ["One,Two", ["One", "Two"]],
      ["Package One,Package Two", ["Package One", "Package Two"]],
      [" One , Two ", ["One", "Two"]],
      ["One,\n\tTwo", ["One", "Two"]],
      ["One,,Two", ["One", "Two"]],
      [",One,Two,", ["One", "Two"]],
      ["One,One", ["One", "One"]],
      ["", []],
      [" ", []],
      [",", []],
      [" , , ", []],
      [["One", "Two"], ["One", "Two"]],
      [[" One ", "", "Two", "  "], ["One", "Two"]],
      [["One,Two"], ["One,Two"]],
      [[], []],
    ]

    for(const [value, names] of readable) {
      it(`should read ${JSON.stringify(value)} as ${JSON.stringify(names)}`, () => {
        assert.deepEqual(Mfile.dependencyNames(value), names)
      })
    }

    // The mfile is the author's own JSON, so this can be anything at all.
    const unreadable = [
      undefined, null, 0, 5, 1.5, NaN, true, false, {}, {name: "One"},
      {0: "One", length: 1}, [1], ["One", 2], ["One", null], ["One", ["Two"]],
      [{name: "One", version: "1.0.0"}], [undefined], [true],
    ]

    for(const value of unreadable) {
      const shown = value === undefined ? "undefined" : JSON.stringify(value)

      it(`should not read ${shown} as dependencies`, () => {
        assert.equal(Mfile.dependencyNames(value), null)
      })
    }

    it("should leave the list it was given untouched", () => {
      const given = [" One ", "Two"]
      Mfile.dependencyNames(given)

      assert.deepEqual(given, [" One ", "Two"])
    })
  })

  describe("config.lua mapping", () => {
    // Regression: dependencies was accepted in the mfile and then dropped,
    // though Mudlet reads it from config.lua.
    it("should carry dependencies into config.lua", () => {
      assert.equal(Mfile.MFILE_TO_CONFIG.get("dependencies"), "dependencies")
    })

    it("should carry dependencies back out when unpacking", () => {
      assert.equal(Mfile.CONFIG_TO_MFILE.get("dependencies"), "dependencies")
    })

    it("should map only fields the mfile has", () => {
      for(const field of Mfile.MFILE_TO_CONFIG.keys())
        assert.ok(Mfile.FIELDS.includes(field), field)
    })

    it("should map each config.lua key back to the field it came from", () => {
      assert.equal(Mfile.CONFIG_TO_MFILE.size, Mfile.MFILE_TO_CONFIG.size)

      for(const [field, key] of Mfile.MFILE_TO_CONFIG)
        assert.equal(Mfile.CONFIG_TO_MFILE.get(key), field)
    })

    it("should keep build-only fields out of config.lua", () => {
      for(const field of ["outputFile", "ignore"])
        assert.equal(Mfile.MFILE_TO_CONFIG.has(field), false, field)
    })
  })
})
