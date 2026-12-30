import {after, before, describe, it} from "node:test"
import assert from "node:assert/strict"
import {execFile} from "node:child_process"
import {mkdir, readFile, rm, writeFile} from "node:fs/promises"
import {mkdtempSync} from "node:fs"
import {promisify} from "node:util"
import path from "node:path"
import os from "node:os"
import {fileURLToPath} from "node:url"

import AdmZip from "adm-zip"

/*
  A muddler project should build to a package Mudlet treats the same way,
  whichever tool built it. These tests build whole projects through the CLI and
  read what lands in the package: the XML Mudlet imports, and config.lua.
*/

const exec = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.resolve(__dirname, "../../src/cli.js")

/**
 * Runs the CLI, capturing exit code instead of throwing.
 *
 * @param {Array<string>} args - Arguments after the CLI path.
 * @returns {Promise<{stdout: string, stderr: string, code: number, all: string}>}
 */
async function muddy(...args) {
  try {
    const {stdout, stderr} = await exec("node", [CLI, ...args])

    return {stdout, stderr, code: 0, all: stdout + stderr}
  } catch(err) {
    const stdout = err.stdout ?? ""
    const stderr = err.stderr ?? ""

    return {stdout, stderr, code: err.code ?? 1, all: stdout + stderr}
  }
}

/**
 * Writes a file, creating its directory first.
 *
 * @param {string} file - Path to the file.
 * @param {string} content - What to write.
 * @returns {Promise<void>}
 */
async function write(file, content) {
  await mkdir(path.dirname(file), {recursive: true})
  await writeFile(file, content)
}

/**
 * Lays out a project: an mfile, and one JSON file per module type given.
 *
 * @param {string} dir - Project directory.
 * @param {object} mfile - The mfile's contents.
 * @param {Record<string, Array<object>>} modules - Definitions by type, e.g.
 *   `{timers: [...]}`. Each gets inline `script` unless it sets one.
 * @returns {Promise<void>}
 */
async function project(dir, mfile, modules) {
  await write(path.join(dir, "mfile"), JSON.stringify(mfile, null, 2) + "\n")
  await mkdir(path.join(dir, "src"), {recursive: true})

  for(const [kind, definitions] of Object.entries(modules)) {
    const withScripts = definitions.map(d => ({script: "x = 1", ...d}))

    await write(
      path.join(dir, "src", kind, `${kind}.json`),
      JSON.stringify(withScripts, null, 2) + "\n"
    )
  }
}

/**
 * Reads the one element of the built XML that carries the given name.
 *
 * @param {string} xml - The package XML.
 * @param {string} name - The module's name.
 * @returns {string} The element, from its opening tag to the next module.
 */
function element(xml, name) {
  const at = xml.indexOf(`<name>${name}</name>`)
  assert.notEqual(at, -1, `no module named ${name}`)

  const start = xml.lastIndexOf("<", at - 1)
  const open = xml.lastIndexOf("\n", start)
  const next = xml.indexOf("<name>", at + 1)
  const own = xml.slice(open, next === -1 ? undefined : next)

  // Up to the next module's name takes in that module's opening tag, whose
  // attributes are not this one's. Leave that last tag off.
  return next === -1 ? own : own.slice(0, own.lastIndexOf("<"))
}

/**
 * Reads a file out of a built .mpackage.
 *
 * @param {string} mpackage - Path to the .mpackage.
 * @param {string} entry - The entry's name inside it.
 * @returns {string} The entry's text.
 */
function fromPackage(mpackage, entry) {
  return new AdmZip(mpackage).readAsText(entry)
}

describe("muddler parity", () => {
  let tmpDir

  before(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "muddy-parity-"))
  })

  after(async() => {
    await rm(tmpDir, {recursive: true, force: true})
  })

  describe("a project written for muddler", () => {
    let dir
    let built
    let xml
    let config

    before(async() => {
      dir = path.join(tmpDir, "whole")

      await project(dir, {
        package: "Whole",
        version: "1.0.0",
        author: "t",
        title: "Whole",
        dependencies: "Package One, Package Two",
      }, {
        timers: [
          {name: "Mins", minutes: "15"},
          {name: "Parts", hours: 1, seconds: "5", milliseconds: "250"},
          {name: "Timed", time: "00:00:02.000"},
          {name: "Both", time: "00:00:03.000", minutes: "9"},
          {name: "Zero"},
        ],
        triggers: [
          {name: "Green", patterns: [{pattern: "2,0", type: "color"}]},
          {name: "AnyOnRed", patterns: [{pattern: "IGNORE,1", type: "colour"}]},
          {name: "Untyped", patterns: [{pattern: "you hit"}]},
          {name: "Prompt", patterns: [{type: "prompt"}]},
          {name: "Bare", highlight: "yes", patterns: [{pattern: "x", type: "substring"}]},
          {name: "Mixed", patterns: [
            {pattern: "^a$", type: "regex"},
            {pattern: "3", type: "spacer"},
            {pattern: "9,IGNORE", type: "color"},
            {type: "prompt"},
            {pattern: "b"},
          ]},
        ],
        keys: [
          {name: "Caps", keys: "caps"},
          {name: "Ctl", keys: "ctl+g"},
          {name: "Raw", keyCode: "19088743", keyModifier: 67108864},
        ],
      })

      built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)

      xml = await readFile(path.join(dir, "build", "Whole.xml"), "utf8")
      config = fromPackage(path.join(dir, "build", "Whole.mpackage"), "config.lua")
    })

    it("builds a time from minutes", () => {
      assert.match(element(xml, "Mins"), /<time>00:15:00\.000<\/time>/)
    })

    it("builds a time from several parts", () => {
      assert.match(element(xml, "Parts"), /<time>01:00:05\.250<\/time>/)
    })

    it("keeps a time given whole", () => {
      assert.match(element(xml, "Timed"), /<time>00:00:02\.000<\/time>/)
    })

    it("uses time over the parts, and says so", () => {
      assert.match(element(xml, "Both"), /<time>00:00:03\.000<\/time>/)
      assert.match(built.all, /Timer 'Both' sets time and also minutes/)
    })

    it("leaves a timer with no time at zero", () => {
      assert.match(element(xml, "Zero"), /<time>00:00:00\.000<\/time>/)
    })

    it("writes no part of a time into the package", () => {
      for(const field of ["hours", "minutes", "seconds", "milliseconds"])
        assert.doesNotMatch(xml, new RegExp(`<${field}>`), field)
    })

    it("stores a colour pattern the way Mudlet reads it", () => {
      const green = element(xml, "Green")

      assert.match(green, /<string>ANSI_COLORS_F\{002\}_B\{000\}<\/string>/)
      assert.match(green, /<integer>6<\/integer>/)
      assert.match(green, /isColorTrigger="yes" isColorTriggerFg="yes" isColorTriggerBg="yes"/)
    })

    it("stores a colour pattern that ignores one side", () => {
      const any = element(xml, "AnyOnRed")

      assert.match(any, /<string>ANSI_COLORS_F\{IGNORE\}_B\{001\}<\/string>/)
      assert.match(any, /isColorTrigger="yes" isColorTriggerFg="no" isColorTriggerBg="yes"/)
    })

    it("leaves no colour pattern in the spelling it was typed in", () => {
      assert.doesNotMatch(xml, /<string>2,0<\/string>/)
      assert.doesNotMatch(xml, /<string>IGNORE,1<\/string>/)
      assert.doesNotMatch(xml, /<string>9,IGNORE<\/string>/)
    })

    it("takes a pattern with no type as a substring", () => {
      const untyped = element(xml, "Untyped")

      assert.match(untyped, /<string>you hit<\/string>/)
      assert.match(untyped, /<regexCodePropertyList>\s*<integer>0<\/integer>\s*<\/regexCodePropertyList>/)
    })

    it("builds a prompt pattern that has no text", () => {
      const prompt = element(xml, "Prompt")

      assert.match(prompt, /<regexCodeList>\s*<string\/>\s*<\/regexCodeList>/)
      assert.match(prompt, /<regexCodePropertyList>\s*<integer>7<\/integer>\s*<\/regexCodePropertyList>/)
    })

    it("gives a highlight with no colours Mudlet's red on yellow", () => {
      const bare = element(xml, "Bare")

      assert.match(bare, /isColorizerTrigger="yes"/)
      assert.match(bare, /<mFgColor>#ff0000<\/mFgColor>/)
      assert.match(bare, /<mBgColor>#ffff00<\/mBgColor>/)
    })

    it("keeps mixed patterns in order, each with its own code", () => {
      const mixed = element(xml, "Mixed")
      const strings = [...mixed.matchAll(/<string>(.*?)<\/string>|<string\/>/g)].map(m => m[1] ?? "")
      const codes = [...mixed.matchAll(/<integer>(\d+)<\/integer>/g)].map(m => Number(m[1]))

      assert.deepEqual(strings, ["^a$", "3", "ANSI_COLORS_F{009}_B{IGNORE}", "", "b"])
      assert.deepEqual(codes, [1, 5, 6, 7, 0])
      assert.match(mixed, /isColorTriggerFg="yes" isColorTriggerBg="no"/)
    })

    it("binds muddler's caps", () => {
      assert.match(element(xml, "Caps"), /<keyCode>16777252<\/keyCode>\s*<keyModifier>0<\/keyModifier>/)
    })

    it("binds muddler's ctl as Ctrl", () => {
      assert.match(element(xml, "Ctl"), /<keyCode>71<\/keyCode>\s*<keyModifier>67108864<\/keyModifier>/)
    })

    it("binds a key given by its codes", () => {
      assert.match(element(xml, "Raw"), /<keyCode>19088743<\/keyCode>\s*<keyModifier>67108864<\/keyModifier>/)
    })

    it("warns about none of the keys", () => {
      assert.doesNotMatch(built.all, /unknown key token|no 'keys' chord/)
    })

    it("writes dependencies into config.lua, joined as Mudlet joins them", () => {
      assert.match(config, /^dependencies = \[\[Package One,Package Two\]\]$/m)
    })

    describe("unpacked again", () => {
      let out
      const json = async(...parts) =>
        JSON.parse(await readFile(path.join(out, "src", ...parts), "utf8"))

      before(async() => {
        out = path.join(tmpDir, "whole-out")

        const unpacked = await muddy(
          "unpack", path.join(dir, "build", "Whole.mpackage"), out, "--no-helper"
        )
        assert.equal(unpacked.code, 0, `unpack failed: ${unpacked.all}`)
      })

      it("gives colour patterns back as an author writes them", async() => {
        const triggers = await json("triggers", "triggers.json")
        const patterns = name => triggers.find(t => t.name === name).patterns

        assert.deepEqual(patterns("Green"), [{pattern: "2,0", type: "color"}])
        assert.deepEqual(patterns("AnyOnRed"), [{pattern: "IGNORE,1", type: "color"}])
        assert.deepEqual(patterns("Mixed"), [
          {pattern: "^a$", type: "regex"},
          {pattern: "3", type: "spacer"},
          {pattern: "9,IGNORE", type: "color"},
          {pattern: "", type: "prompt"},
          {pattern: "b", type: "substring"},
        ])
      })

      it("gives each timer back its whole time", async() => {
        const timers = await json("timers", "timers.json")

        assert.deepEqual(
          timers.map(t => [t.name, t.time]),
          [
            ["Mins", "00:15:00.000"],
            ["Parts", "01:00:05.250"],
            ["Timed", "00:00:02.000"],
            ["Both", "00:00:03.000"],
            ["Zero", "00:00:00.000"],
          ]
        )
      })

      // Regression: a key with no name came back with an empty chord and
      // nothing else, and the binding was gone after a rebuild.
      it("keeps the codes of a key it has no name for", async() => {
        const keys = await json("keys", "keys.json")
        const raw = keys.find(k => k.name === "Raw")

        // As strings of digits, the form the schema gives these two.
        assert.equal(raw.keys, "")
        assert.equal(raw.keyCode, "19088743")
        assert.equal(raw.keyModifier, "67108864")
      })

      it("gives a key it can name its chord, and no codes", async() => {
        const keys = await json("keys", "keys.json")

        for(const [name, chord] of [["Caps", "CapsLock"], ["Ctl", "Ctrl+G"]]) {
          const key = keys.find(k => k.name === name)

          assert.equal(key.keys, chord)
          assert.equal("keyCode" in key, false, name)
          assert.equal("keyModifier" in key, false, name)
        }
      })

      it("gives the mfile back its dependencies", async() => {
        const mfile = JSON.parse(await readFile(path.join(out, "mfile"), "utf8"))

        assert.equal(mfile.dependencies, "Package One,Package Two")
      })

      it("rebuilds to the same items", async() => {
        const rebuilt = await muddy(out)
        assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

        const again = await readFile(path.join(out, "build", "Whole.xml"), "utf8")

        assert.equal(again, xml)
      })
    })
  })

  describe("a package Mudlet exported", () => {
    // Mudlet's exports write a colour pattern as "FG6BG2", in a numbering
    // older than ANSI's, and convert it as they are read. A package it made
    // must unpack to the colours it means, and rebuild to them.
    let out

    before(async() => {
      const trigger = (name, pattern, code=6) => [
        "    <Trigger isActive=\"yes\" isFolder=\"no\" isTempTrigger=\"no\" isMultiline=\"no\"",
        "     isPerlSlashGOption=\"no\" isColorizerTrigger=\"no\" isFilterTrigger=\"no\"",
        "     isSoundTrigger=\"no\" isColorTrigger=\"yes\" isColorTriggerFg=\"yes\" isColorTriggerBg=\"yes\">",
        `      <name>${name}</name><script>x = 1</script><triggerType>0</triggerType>`,
        "      <conditonLineDelta>0</conditonLineDelta><mStayOpen>0</mStayOpen><mCommand/>",
        "      <packageName/><mFgColor>#ff0000</mFgColor><mBgColor>#ffff00</mBgColor>",
        "      <mSoundFile/><colorTriggerFgColor>#000000</colorTriggerFgColor>",
        "      <colorTriggerBgColor>#000000</colorTriggerBgColor>",
        `      <regexCodeList><string>${pattern}</string></regexCodeList>`,
        `      <regexCodePropertyList><integer>${code}</integer></regexCodePropertyList>`,
        "    </Trigger>",
      ].join("\n")

      const xml = [
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        "<!DOCTYPE MudletPackage>",
        "<MudletPackage version=\"1.001\">",
        "  <TriggerPackage>",
        trigger("Exported", "FG6BG2"),
        trigger("ExportedWords", "FG0BG-2"),
        trigger("ExportedHigh", "FG208BG16"),
        trigger("Padded", "ANSI_COLORS_F{002}_B{000}"),
        trigger("Words", "ANSI_COLORS_F{DEFAULT}_B{IGNORE}"),
        trigger("Odd", "no colour here"),
        // Text that reads as a colour, in a pattern that is not one.
        trigger("Plain", "FG6BG2", 0),
        trigger("PlainPair", "2,0", 1),
        "  </TriggerPackage>",
        "</MudletPackage>",
      ].join("\n")

      const zip = new AdmZip()
      zip.addFile("Made.xml", Buffer.from(xml))
      zip.addFile("config.lua", Buffer.from(
        "mpackage = [[Made]]\nversion = [[1.0.0]]\ndependencies = [[Alpha,Beta]]\n"
      ))

      const mpackage = path.join(tmpDir, "Made.mpackage")
      zip.writeZip(mpackage)

      out = path.join(tmpDir, "made-out")

      const unpacked = await muddy("unpack", mpackage, out, "--no-helper")
      assert.equal(unpacked.code, 0, `unpack failed: ${unpacked.all}`)
    })

    const patternsOf = async name => {
      const triggers = JSON.parse(
        await readFile(path.join(out, "src", "triggers", "triggers.json"), "utf8")
      )

      return triggers.find(t => t.name === name).patterns
    }

    // Regression: "FG6BG2" came back as typed, and every rebuild warned that
    // Mudlet would not match it. Read as ANSI numbers it would have been cyan
    // on green, where it is green on black.
    it("unpacks an exported colour pattern to the ANSI colours it means", async() => {
      assert.deepEqual(await patternsOf("Exported"), [{pattern: "2,0", type: "color"}])
      assert.deepEqual(await patternsOf("ExportedWords"), [{pattern: "DEFAULT,IGNORE", type: "color"}])
      assert.deepEqual(await patternsOf("ExportedHigh"), [{pattern: "208,7", type: "color"}])
    })

    it("unpacks a padded colour pattern to plain numbers", async() => {
      assert.deepEqual(await patternsOf("Padded"), [{pattern: "2,0", type: "color"}])
      assert.deepEqual(await patternsOf("Words"), [{pattern: "DEFAULT,IGNORE", type: "color"}])
    })

    it("keeps a colour pattern it cannot read as it found it", async() => {
      assert.deepEqual(await patternsOf("Odd"), [{pattern: "no colour here", type: "color"}])
    })

    it("leaves text that reads as a colour alone in other patterns", async() => {
      assert.deepEqual(await patternsOf("Plain"), [{pattern: "FG6BG2", type: "substring"}])
      assert.deepEqual(await patternsOf("PlainPair"), [{pattern: "2,0", type: "regex"}])
    })

    it("unpacks dependencies it did not write", async() => {
      const mfile = JSON.parse(await readFile(path.join(out, "mfile"), "utf8"))

      assert.equal(mfile.dependencies, "Alpha,Beta")
    })

    it("rebuilds with the colour patterns Mudlet wrote", async() => {
      const rebuilt = await muddy(out)
      assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

      const xml = await readFile(path.join(out, "build", "Made.xml"), "utf8")

      assert.match(element(xml, "Exported"), /<string>ANSI_COLORS_F\{002\}_B\{000\}<\/string>/)
      assert.match(element(xml, "ExportedWords"), /<string>ANSI_COLORS_F\{DEFAULT\}_B\{IGNORE\}<\/string>/)
      assert.match(element(xml, "ExportedHigh"), /<string>ANSI_COLORS_F\{208\}_B\{007\}<\/string>/)
      assert.match(element(xml, "Padded"), /<string>ANSI_COLORS_F\{002\}_B\{000\}<\/string>/)
      assert.match(element(xml, "Words"), /<string>ANSI_COLORS_F\{DEFAULT\}_B\{IGNORE\}<\/string>/)
      assert.match(element(xml, "Odd"), /<string>no colour here<\/string>/)
      assert.match(element(xml, "Plain"), /<string>FG6BG2<\/string>/)
      assert.match(element(xml, "PlainPair"), /<string>2,0<\/string>/)

      // One warning, for the one pattern Mudlet would match nothing with.
      assert.equal(rebuilt.all.match(/colour pattern/g).length, 1)
      assert.match(rebuilt.all, /Trigger 'Odd' colour pattern 'no colour here'/)
    })
  })

  describe("keys from a package Mudlet exported", () => {
    // Mudlet before 4.11 wrote -1 for the codes of every key folder and
    // unbound key, and it still takes a code below zero or past Qt's last key
    // for no key at all.
    let out
    let keys
    let unpacked

    before(async() => {
      const key = (tag, name, keyCode, keyModifier, inner="") => [
        `<${tag} isActive="yes" isFolder="${tag === "KeyGroup" ? "yes" : "no"}">`,
        `<name>${name}</name><packageName></packageName><script>x = 1</script>`,
        `<command></command><keyCode>${keyCode}</keyCode><keyModifier>${keyModifier}</keyModifier>`,
        inner,
        `</${tag}>`,
      ].join("\n")

      const xml = [
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        "<!DOCTYPE MudletPackage>",
        "<MudletPackage version=\"1.001\">",
        "<KeyPackage>",
        key("KeyGroup", "OldGroup", -1, -1, key("Key", "Inside", 71, 67108864)),
        key("Key", "Unbound", -1, -1),
        key("Key", "Unknown", 33554431, 0),
        key("Key", "Past", 33554432, 0),
        key("Key", "Zero", 0, 0),
        key("Key", "NoName", 19088743, -1),
        // Ctrl with Qt's GroupSwitch bit, which muddy has no name for.
        key("Key", "OddModifier", 71, 67108864 + 1073741824),
        "</KeyPackage>",
        "</MudletPackage>",
      ].join("\n")

      const zip = new AdmZip()
      zip.addFile("OldKeys.xml", Buffer.from(xml))
      zip.addFile("config.lua", Buffer.from("mpackage = [[OldKeys]]\nversion = [[1.0.0]]\n"))

      const mpackage = path.join(tmpDir, "OldKeys.mpackage")
      zip.writeZip(mpackage)

      out = path.join(tmpDir, "oldkeys-out")
      unpacked = await muddy("unpack", mpackage, out, "--no-helper")
      assert.equal(unpacked.code, 0, `unpack failed: ${unpacked.all}`)

      // The folder comes ahead of the top level's keys, where a directory
      // would build after them, so it is an entry in the JSON.
      const top = JSON.parse(
        await readFile(path.join(out, "src", "keys", "keys.json"), "utf8")
      )

      keys = [...top, ...top.find(k => k.name === "OldGroup").children]
    })

    const named = name => keys.find(k => k.name === name)

    // Regression: these came back as "keyCode": -1, which no build accepts.
    for(const name of ["Unbound", "Unknown", "Past", "Zero"]) {
      it(`unpacks ${name}, which binds no key, with no codes`, () => {
        const key = named(name)

        assert.equal(key.keys, "")
        assert.equal("keyCode" in key, false)
        assert.equal("keyModifier" in key, false)
      })
    }

    it("says nothing of a key that binds none", () => {
      assert.doesNotMatch(unpacked.all, /'(Unbound|Unknown|Past|Zero|OldGroup)' is bound/)
    })

    it("unpacks a key inside an old folder as usual", () => {
      assert.deepEqual(named("Inside"), {
        name: "Inside", isActive: "yes", isFolder: "no", keys: "Ctrl+G",
      })
    })

    it("drops a modifier below zero from a key it has no name for", () => {
      const key = named("NoName")

      assert.equal(key.keyCode, "19088743")
      assert.equal(key.keyModifier, "0")
    })

    // Regression: the bit was lost without a word.
    it("keeps a modifier that has a bit muddy cannot name", () => {
      const key = named("OddModifier")

      assert.equal(key.keys, "Ctrl+G")
      assert.equal("keyCode" in key, false)
      assert.equal(key.keyModifier, String(67108864 + 1073741824))
    })

    it("rebuilds every one of them", async() => {
      const rebuilt = await muddy(out)
      assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

      const xml = await readFile(path.join(out, "build", "OldKeys.xml"), "utf8")
      const codes = name => [
        /<keyCode>(-?\d+)<\/keyCode>/.exec(element(xml, name))[1],
        /<keyModifier>(-?\d+)<\/keyModifier>/.exec(element(xml, name))[1],
      ]

      assert.deepEqual(codes("Inside"), ["71", "67108864"])
      assert.deepEqual(codes("NoName"), ["19088743", "0"])
      assert.deepEqual(codes("OddModifier"), ["71", String(67108864 + 1073741824)])
      assert.deepEqual(codes("Unbound"), ["0", "0"])
      assert.doesNotMatch(xml, /<keyCode>-1<|<keyModifier>-1</)
    })
  })

  describe("dependencies", () => {
    /**
     * Builds a one-script project with the given `dependencies` and returns
     * the build's output beside the config.lua it packed.
     *
     * @param {string} name - A name for the project, unique to the test.
     * @param {unknown} dependencies - The mfile's `dependencies`.
     * @returns {Promise<{built: object, config: string}>}
     */
    async function withDependencies(name, dependencies) {
      const dir = path.join(tmpDir, name)

      await project(
        dir,
        {package: "Dep", version: "1.0.0", dependencies},
        {scripts: [{name: "S"}]}
      )

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)

      return {built, config: fromPackage(path.join(dir, "build", "Dep.mpackage"), "config.lua")}
    }

    it("writes one dependency", async() => {
      const {config} = await withDependencies("dep-one", "Only")

      assert.match(config, /^dependencies = \[\[Only\]\]$/m)
    })

    it("tidies the spaces and stray commas out of a list", async() => {
      const {config} = await withDependencies("dep-tidy", " One ,, Two , ")

      assert.match(config, /^dependencies = \[\[One,Two\]\]$/m)
    })

    it("takes a list of names", async() => {
      const {config} = await withDependencies("dep-list", ["One", " Two "])

      assert.match(config, /^dependencies = \[\[One,Two\]\]$/m)
    })

    it("keeps a name that holds ]] intact", async() => {
      const {config} = await withDependencies("dep-brackets", "Odd]]Name,Two")

      assert.match(config, /^dependencies = \[=\[Odd\]\]Name,Two\]=\]$/m)
    })

    for(const [name, empty] of [["blank", ""], ["spaces", " , "], ["nothing", []]]) {
      it(`writes no line for dependencies that are ${JSON.stringify(empty)}`, async() => {
        const {built, config} = await withDependencies(`dep-${name}`, empty)

        assert.doesNotMatch(config, /dependencies/)
        assert.doesNotMatch(built.all, /dependencies must be/)
      })
    }

    it("writes no line when the mfile has none", async() => {
      const dir = path.join(tmpDir, "dep-absent")

      await project(dir, {package: "Dep", version: "1.0.0"}, {scripts: [{name: "S"}]})

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(
        fromPackage(path.join(dir, "build", "Dep.mpackage"), "config.lua"),
        /dependencies/
      )
    })

    const wrong = [
      ["a number", 5],
      ["true", true],
      ["an object", {One: "1.0.0"}],
      ["a list of objects", [{name: "One", version: "1.0.0"}]],
      ["a list with a number in it", ["One", 2]],
    ]

    for(const [what, value] of wrong) {
      // Never "[object Object]" or "true" in the package: the build goes on
      // without the line, and says why.
      it(`leaves out dependencies that are ${what}, with a warning`, async() => {
        const {built, config} = await withDependencies(
          `dep-${what.replaceAll(" ", "-")}`, value
        )

        assert.doesNotMatch(config, /dependencies/)
        assert.doesNotMatch(config, /object Object|true/)
        assert.match(built.all, /dependencies must be a comma-separated string/)
      })
    }
  })

  describe("builds that must fail", () => {
    /**
     * Builds a project holding one definition and returns the outcome. The
     * failure's own words are only printed in nerd mode, so that is on.
     *
     * @param {string} name - A name for the project, unique to the test.
     * @param {string} kind - The module type, e.g. "timers".
     * @param {object} definition - The one definition to build.
     * @returns {Promise<{built: object, dir: string}>}
     */
    async function buildOne(name, kind, definition) {
      const dir = path.join(tmpDir, name)

      await project(dir, {package: "Bad", version: "1.0.0"}, {[kind]: [definition]})

      return {built: await muddy(dir, "--nerd"), dir}
    }

    /**
     * Asserts that a build wrote no package and gave the expected reason.
     *
     * @param {{built: object, dir: string}} outcome - From {@link buildOne}.
     * @param {RegExp} reason - What the output must say.
     * @returns {Promise<void>}
     */
    async function assertFailed({built, dir}, reason) {
      assert.match(built.all, reason)
      assert.match(built.all, /Something Went Wrong/)

      await assert.rejects(
        readFile(path.join(dir, "build", "Bad.mpackage")),
        {code: "ENOENT"},
        "a failed build must not leave a package behind"
      )
    }

    const failures = [
      ["timer-minutes-60", "timers", {name: "T", minutes: 60},
        /Timer 'T' minutes must be a whole number from 0 to 59/],
      ["timer-hours-24", "timers", {name: "T", hours: "24"},
        /Timer 'T' hours must be a whole number from 0 to 23/],
      ["timer-ms-1000", "timers", {name: "T", milliseconds: 1000},
        /Timer 'T' milliseconds must be a whole number from 0 to 999/],
      ["timer-negative", "timers", {name: "T", seconds: -1},
        /Timer 'T' seconds must be a whole number from 0 to 59/],
      ["timer-fraction", "timers", {name: "T", seconds: 1.5},
        /Timer 'T' seconds must be a whole number from 0 to 59/],
      ["timer-word", "timers", {name: "T", minutes: "five"},
        /Timer 'T' minutes must be a whole number from 0 to 59/],
      // JSON true reaches the timer as "yes", and is still not a number.
      ["timer-true", "timers", {name: "T", minutes: true},
        /Timer 'T' minutes must be a whole number from 0 to 59/],
      ["timer-bad-time", "timers", {name: "T", time: "15:00"},
        /time must match format/],
      ["timer-time-past-limit", "timers", {name: "T", time: "00:00:75.000"},
        /Timer 'T' time must be from 00:00:00\.000 to 23:59:59\.999/],
      ["trigger-unknown-type", "triggers", {name: "G", patterns: [{pattern: "x", type: "regexp"}]},
        /Unknown pattern type 'regexp'/],
      ["trigger-no-text", "triggers", {name: "G", patterns: [{type: "regex"}]},
        /Trigger 'G' has a regex pattern with no 'pattern' text/],
      ["trigger-colour-no-text", "triggers", {name: "G", patterns: [{type: "color"}]},
        /Trigger 'G' has a color pattern with no 'pattern' text/],
      ["trigger-patterns-text", "triggers", {name: "G", patterns: "you hit"},
        /Trigger 'G' patterns must be a list/],
      ["trigger-entry-text", "triggers", {name: "G", patterns: ["you hit"]},
        /Trigger 'G' patterns must each be an object/],
      ["trigger-bad-highlight", "triggers", {name: "G", highlight: "yes", highlightFG: "red", patterns: []},
        /mFgColor must be hex color or 'transparent'/],
      ["key-bad-code", "keys", {name: "K", keyCode: "f5"},
        /Key 'K' keyCode must be a whole number/],
      ["key-bad-modifier", "keys", {name: "K", keys: "g", keyModifier: -1},
        /Key 'K' keyModifier must be a whole number/],
    ]

    for(const [name, kind, definition, reason] of failures) {
      it(`fails on ${name}, and writes no package`, async() => {
        await assertFailed(await buildOne(name, kind, definition), reason)
      })
    }

    it("fails on a bad item nested inside a good one", async() => {
      const outcome = await buildOne("nested-bad", "timers", {
        name: "Group",
        isFolder: "yes",
        children: [{name: "Fine", minutes: 1}, {name: "Inner", seconds: 99}],
      })

      await assertFailed(outcome, /Timer 'Inner' seconds must be a whole number from 0 to 59/)
    })
  })

  describe("builds that warn and carry on", () => {
    it("builds an unreadable colour pattern as typed, and says so", async() => {
      const dir = path.join(tmpDir, "warn-colour")

      await project(dir, {package: "Warn", version: "1.0.0"}, {
        triggers: [{name: "Odd", patterns: [{pattern: "red,blue", type: "color"}]}],
      })

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.match(built.all, /Trigger 'Odd' colour pattern 'red,blue'/)

      const xml = await readFile(path.join(dir, "build", "Warn.xml"), "utf8")

      assert.match(xml, /<string>red,blue<\/string>/)
    })

    it("says nothing about a colour pattern it can read", async() => {
      const dir = path.join(tmpDir, "quiet-colour")

      await project(dir, {package: "Quiet", version: "1.0.0"}, {
        triggers: [{name: "Fine", patterns: [{pattern: "2,0", type: "color"}]}],
      })

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(built.all, /colour pattern/)
    })
  })
})
