import {describe, it} from "node:test"
import assert from "node:assert/strict"
import Type from "../../src/Type.js"

describe("Type", () => {
  describe("SINGLE", () => {
    it("should contain all single type names", () => {
      const expected = ["alias", "button", "key", "script", "timer", "trigger"]
      assert.deepEqual(Type.SINGLE, expected)
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.SINGLE))
    })
  })

  describe("PLURAL", () => {
    it("should contain all plural type names", () => {
      const expected = ["aliases", "buttons", "keys", "scripts", "timers", "triggers"]
      assert.deepEqual(Type.PLURAL, expected)
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.PLURAL))
    })
  })

  describe("TO_PLURAL", () => {
    it("should map singular to plural", () => {
      assert.equal(Type.TO_PLURAL.alias, "aliases")
      assert.equal(Type.TO_PLURAL.button, "buttons")
      assert.equal(Type.TO_PLURAL.key, "keys")
      assert.equal(Type.TO_PLURAL.script, "scripts")
      assert.equal(Type.TO_PLURAL.timer, "timers")
      assert.equal(Type.TO_PLURAL.trigger, "triggers")
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.TO_PLURAL))
    })
  })

  describe("TO_SINGLE", () => {
    it("should map plural to singular", () => {
      assert.equal(Type.TO_SINGLE.aliases, "alias")
      assert.equal(Type.TO_SINGLE.buttons, "button")
      assert.equal(Type.TO_SINGLE.keys, "key")
      assert.equal(Type.TO_SINGLE.scripts, "script")
      assert.equal(Type.TO_SINGLE.timers, "timer")
      assert.equal(Type.TO_SINGLE.triggers, "trigger")
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.TO_SINGLE))
    })
  })

  describe("CLASS", () => {
    it("should contain class constructors for each type", () => {
      assert.ok(Type.CLASS.aliases)
      assert.ok(Type.CLASS.buttons)
      assert.ok(Type.CLASS.keys)
      assert.ok(Type.CLASS.scripts)
      assert.ok(Type.CLASS.timers)
      assert.ok(Type.CLASS.triggers)
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.CLASS))
    })
  })

  describe("TYPES", () => {
    it("should contain uppercase type names", () => {
      assert.ok(Type.TYPES.ALIAS)
      assert.ok(Type.TYPES.BUTTON)
      assert.ok(Type.TYPES.KEY)
      assert.ok(Type.TYPES.SCRIPT)
      assert.ok(Type.TYPES.TIMER)
      assert.ok(Type.TYPES.TRIGGER)
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.TYPES))
    })
  })

  describe("Mudlet's names", () => {
    // An author's button is Mudlet's Action. Every name muddy writes into a
    // package for a button, or looks for in one, follows from that.
    it("should name each type's element as Mudlet does", () => {
      assert.deepEqual({...Type.ELEMENT}, {
        aliases: "Alias",
        buttons: "Action",
        keys: "Key",
        scripts: "Script",
        timers: "Timer",
        triggers: "Trigger",
      })
    })

    it("should name each type's package as Mudlet does", () => {
      assert.deepEqual({...Type.PACKAGES}, {
        aliases: "AliasPackage",
        buttons: "ActionPackage",
        keys: "KeyPackage",
        scripts: "ScriptPackage",
        timers: "TimerPackage",
        triggers: "TriggerPackage",
      })
    })

    it("should build each type with the class named for its element", () => {
      for(const kind of Type.PLURAL)
        assert.equal(Type.CLASS[kind].name, Type.ELEMENT[kind], kind)
    })

    it("should keep the project's own name for the folder and file", () => {
      assert.equal(Type.FILES.buttons, "buttons.json")
      assert.equal(Type.TO_SINGLE.buttons, "button")
    })

    it("should be frozen", () => {
      assert.ok(Object.isFrozen(Type.ELEMENT))
    })
  })
})
