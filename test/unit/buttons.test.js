import {after, before, describe, it} from "node:test"
import assert from "node:assert/strict"
import {execFile, spawn} from "node:child_process"
import {mkdir, readdir, readFile, rm, stat, writeFile} from "node:fs/promises"
import {mkdtempSync} from "node:fs"
import {promisify} from "node:util"
import path from "node:path"
import os from "node:os"
import {fileURLToPath} from "node:url"

import AdmZip from "adm-zip"

/*
  Buttons, built through the CLI from whole projects. Mudlet calls a button an
  Action: a top-level folder is a toolbar, a folder inside one is a menu, and
  anything else is a button. These tests read what lands in the package.
*/

const exec = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.resolve(__dirname, "../../src/cli.js")

/**
 * Runs the CLI, capturing exit code instead of throwing.
 *
 * @param {Array<string>} args - Arguments after the CLI path.
 * @returns {Promise<{code: number, all: string}>} Exit code and all output.
 */
async function muddy(...args) {
  try {
    const {stdout, stderr} = await exec("node", [CLI, ...args])

    return {code: 0, all: stdout + stderr}
  } catch(err) {
    return {code: err.code ?? 1, all: (err.stdout ?? "") + (err.stderr ?? "")}
  }
}

/**
 * Runs `muddy --generate` in a directory, answering its questions.
 *
 * @param {string} cwd - Where to generate.
 * @param {Array<string>} answers - One line per question.
 * @returns {Promise<number>} The exit code.
 */
function generate(cwd, answers) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [CLI, "--generate"], {cwd, stdio: ["pipe", "ignore", "ignore"]})

    child.on("error", reject)
    child.on("close", resolve)
    child.stdin.write(answers.join("\n") + "\n")
    child.stdin.end()
  })
}

/**
 * Whether a path exists.
 *
 * @param {string} file - The path.
 * @returns {Promise<boolean>} Whether something is there.
 */
async function exists(file) {
  try {
    await stat(file)

    return true
  } catch {
    return false
  }
}

/**
 * Writes a JSON file, creating its directory first.
 *
 * @param {string} file - Path to the file.
 * @param {unknown} data - What to write.
 * @returns {Promise<void>}
 */
async function writeJSON(file, data) {
  await mkdir(path.dirname(file), {recursive: true})
  await writeFile(file, JSON.stringify(data, null, 2) + "\n")
}

/**
 * Reads a JSON file.
 *
 * @param {...string} parts - Path segments.
 * @returns {Promise<unknown>} The parsed contents.
 */
async function readJSON(...parts) {
  return JSON.parse(await readFile(path.join(...parts), "utf8"))
}

/**
 * Gives every button in a list an inline script, so the build has no Lua file
 * to look for.
 *
 * @param {Array<object>} definitions - Button definitions.
 * @returns {Array<object>} The same, each with a script.
 */
function scripted(definitions) {
  return definitions.map(d => ({
    script: "x = 1",
    ...d,
    ...(d.children ? {children: scripted(d.children)} : {}),
  }))
}

/**
 * Lays out a project whose only items are buttons.
 *
 * @param {string} dir - Project directory.
 * @param {string} pkg - The package name.
 * @param {Record<string, Array<object>>} files - Button definitions, keyed by
 *   the directory under `src/buttons` that holds them ("" for the top level).
 * @returns {Promise<void>}
 */
async function project(dir, pkg, files) {
  await writeJSON(path.join(dir, "mfile"), {package: pkg, version: "1.0.0"})
  await mkdir(path.join(dir, "src"), {recursive: true})

  for(const [where, definitions] of Object.entries(files)) {
    await writeJSON(
      path.join(dir, "src", "buttons", where, "buttons.json"),
      scripted(definitions)
    )
  }
}

/**
 * Reads the buttons out of built XML as a tree.
 *
 * @param {string} xml - The package XML.
 * @returns {Array<object>} Each item's tag, attributes, fields and children.
 */
function tree(xml) {
  const section = /<ActionPackage>([\s\S]*)<\/ActionPackage>/.exec(xml)?.[1] ?? ""
  const root = {children: []}
  const stack = [root]
  const token = /<(Action(?:Group)?)((?: [\w]+="[^"]*")*)>|<\/Action(?:Group)?>|<(\w+)>([^<]*)<\/\3>|<(\w+)\/>/g

  for(const match of section.matchAll(token)) {
    const [whole, tag, attributes, field, value, empty] = match

    if(tag) {
      const item = {
        tag,
        ...Object.fromEntries(
          [...attributes.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]])
        ),
        children: [],
      }

      stack.at(-1).children.push(item)
      stack.push(item)
    } else if(whole.startsWith("</")) {
      stack.pop()
    } else {
      stack.at(-1)[field ?? empty] = value ?? ""
    }
  }

  return root.children
}

/**
 * Finds an item by name anywhere in a tree.
 *
 * @param {Array<object>} items - A tree from {@link tree}.
 * @param {string} name - The name to find.
 * @returns {object|undefined} The item.
 */
function find(items, name) {
  for(const item of items) {
    if(item.name === name)
      return item

    const within = find(item.children, name)

    if(within)
      return within
  }
}

describe("buttons", () => {
  let tmpDir

  before(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "muddy-buttons-"))
  })

  after(async() => {
    await rm(tmpDir, {recursive: true, force: true})
  })

  describe("a project with toolbars, a menu and buttons", () => {
    let dir
    let built
    let xml
    let items

    before(async() => {
      dir = path.join(tmpDir, "whole")

      await project(dir, "Whole", {
        // The directory is the toolbar, and the entry of the same name in the
        // level above gives it its settings.
        "": [
          {
            name: "Bar", isFolder: "yes", location: "left",
            orientation: "vertical", buttonColumn: 2,
            css: "QToolBar { border: 0 }",
          },
          {
            name: "Side", isFolder: "yes", isActive: "no",
            location: "floating", posX: -40, posY: "120",
            children: [{name: "Loot", icon: "loot.png"}],
          },
        ],
        "Bar": [
          {
            name: "Menu", isFolder: "yes",
            children: [
              {name: "Heal", commandButtonDown: "heal", buttonRotation: "left"},
            ],
          },
          {name: "Look", commandButtonDown: "look <around> & \"listen\""},
          {
            name: "Toggle", isPushButton: true, commandButtonDown: "on",
            commandButtonUp: "off", mButtonState: "down", isFlatButton: "yes",
          },
        ],
      })

      built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)

      xml = await readFile(path.join(dir, "build", "Whole.xml"), "utf8")
      items = tree(xml)
    })

    it("writes them in an ActionPackage, as Mudlet names it", () => {
      assert.match(xml, /<ActionPackage>/)
      assert.doesNotMatch(xml, /ButtonPackage|<Button/)
    })

    it("makes each top-level folder a toolbar", () => {
      assert.deepEqual(items.map(i => [i.tag, i.name]).sort(), [
        ["ActionGroup", "Bar"],
        ["ActionGroup", "Side"],
      ])
    })

    it("gives a directory's toolbar the settings declared for it", () => {
      const bar = find(items, "Bar")

      assert.equal(bar.location, "2")
      assert.equal(bar.orientation, "1")
      assert.equal(bar.buttonColumn, "2")
      assert.equal(bar.css, "QToolBar { border: 0 }")
      assert.equal(bar.isActive, "yes")
    })

    it("builds one toolbar from a directory and its declaration, not two", () => {
      assert.equal(xml.match(/<name>Bar<\/name>/g).length, 1)
    })

    it("keeps a toolbar's contents in the order they were listed", () => {
      assert.deepEqual(
        find(items, "Bar").children.map(i => [i.tag, i.name]),
        [["ActionGroup", "Menu"], ["Action", "Look"], ["Action", "Toggle"]]
      )
    })

    it("nests a menu's buttons inside the menu", () => {
      const menu = find(items, "Menu")

      assert.deepEqual(menu.children.map(i => i.name), ["Heal"])
      assert.equal(menu.children[0].buttonRotation, "1")
      assert.equal(menu.children[0].commandButtonDown, "heal")
    })

    it("builds a toolbar declared with its buttons inline", () => {
      const side = find(items, "Side")

      assert.equal(side.isActive, "no")
      assert.equal(side.location, "4")
      assert.equal(side.posX, "-40")
      assert.equal(side.posY, "120")
      assert.deepEqual(side.children.map(i => [i.name, i.icon]), [["Loot", "loot.png"]])
    })

    it("builds a push-down button with both of its commands", () => {
      const toggle = find(items, "Toggle")

      assert.equal(toggle.isPushButton, "yes")
      assert.equal(toggle.isFlatButton, "yes")
      assert.equal(toggle.commandButtonDown, "on")
      assert.equal(toggle.commandButtonUp, "off")
      assert.equal(toggle.mButtonState, "2")
    })

    it("leaves a plain button at what Mudlet assumes", () => {
      const look = find(items, "Look")

      assert.equal(look.isPushButton, "no")
      assert.equal(look.useCustomLayout, "no")
      assert.equal(look.commandButtonUp, "")
      assert.equal(look.orientation, "1")
      assert.equal(look.location, "0")
      assert.equal(look.mButtonState, "1")
      assert.equal(look.buttonColumn, "1")
      assert.equal(look.buttonFillerOffset, "0")
      assert.equal(look.script, "x = 1")
    })

    it("escapes a command that would break the XML", () => {
      assert.match(xml, /<commandButtonDown>look &lt;around&gt; &amp; "listen"<\/commandButtonDown>/)
    })

    it("warns about none of it", () => {
      assert.doesNotMatch(built.all, /not inside a toolbar|does not exist/)
    })

    describe("unpacked again", () => {
      let out

      before(async() => {
        out = path.join(tmpDir, "whole-out")

        const unpacked = await muddy(
          "unpack", path.join(dir, "build", "Whole.mpackage"), out, "--no-helper"
        )
        assert.equal(unpacked.code, 0, `unpack failed: ${unpacked.all}`)
        assert.match(unpacked.all, /Unpacking .*buttons/)
      })

      it("gives each toolbar back its settings, in words", async() => {
        const top = await readJSON(out, "src", "buttons", "buttons.json")

        assert.deepEqual(top.find(e => e.name === "Bar"), {
          name: "Bar",
          isActive: "yes",
          isFolder: "yes",
          css: "QToolBar { border: 0 }",
          orientation: "vertical",
          location: "left",
          buttonColumn: 2,
        })
        assert.deepEqual(top.find(e => e.name === "Side"), {
          name: "Side",
          isActive: "no",
          isFolder: "yes",
          location: "floating",
          posX: -40,
          posY: 120,
        })
      })

      it("writes only the settings that differ from Mudlet's", async() => {
        const bar = await readJSON(out, "src", "buttons", "Bar", "buttons.json")

        assert.deepEqual(bar.find(e => e.name === "Look"), {
          name: "Look",
          isActive: "yes",
          isFolder: "no",
          commandButtonDown: "look <around> & \"listen\"",
        })
        assert.deepEqual(bar.find(e => e.name === "Toggle"), {
          name: "Toggle",
          isActive: "yes",
          isFolder: "no",
          isPushButton: "yes",
          isFlatButton: "yes",
          commandButtonUp: "off",
          commandButtonDown: "on",
          mButtonState: "down",
        })
      })

      it("puts a menu's buttons in the menu's directory", async() => {
        const menu = await readJSON(out, "src", "buttons", "Bar", "Menu", "buttons.json")

        assert.deepEqual(menu, [{
          name: "Heal",
          isActive: "yes",
          isFolder: "no",
          commandButtonDown: "heal",
          buttonRotation: "left",
        }])
      })

      it("writes each button's script beside it", async() => {
        const files = await readdir(path.join(out, "src", "buttons", "Bar"))

        assert.ok(files.includes("Look.lua"))
        assert.ok(files.includes("Toggle.lua"))
        assert.equal(
          await readFile(path.join(out, "src", "buttons", "Bar", "Look.lua"), "utf8"),
          "x = 1"
        )
      })

      it("rebuilds to the same buttons", async() => {
        const rebuilt = await muddy(out)
        assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

        const again = await readFile(path.join(out, "build", "Whole.xml"), "utf8")

        assert.deepEqual(tree(again), items)
      })
    })
  })

  describe("a project written for muddler", () => {
    // muddler takes three shorter names for a button's flags, writes a
    // button as vertical and a toolbar as horizontal, and carries a
    // buttonColor that Mudlet no longer reads.
    let items
    let built

    before(async() => {
      const dir = path.join(tmpDir, "muddler-names")

      await project(dir, "Short", {
        "": [{
          name: "Bar",
          isFolder: "yes",
          children: [
            {name: "Push", pushdown: true, commandButtonDown: "on", commandButtonUp: "off"},
            {name: "Flat", flat: "yes", customLayout: true, posX: 4, posY: 8},
            {name: "Off", pushdown: false, flat: "no", customLayout: false},
            {name: "Both", pushdown: "no", isPushButton: "yes"},
            {name: "Tinted", buttonColor: "#ff0000"},
            {name: "Plain"},
          ],
        }],
      })

      built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)

      items = tree(await readFile(path.join(dir, "build", "Short.xml"), "utf8"))
    })

    const flags = name => {
      const {isPushButton, isFlatButton, useCustomLayout} = find(items, name)

      return [isPushButton, isFlatButton, useCustomLayout]
    }

    it("reads pushdown, flat and customLayout, as true or as yes", () => {
      assert.deepEqual(flags("Push"), ["yes", "no", "no"])
      assert.deepEqual(flags("Flat"), ["no", "yes", "yes"])
    })

    it("reads them as off when they say so", () => {
      assert.deepEqual(flags("Off"), ["no", "no", "no"])
      assert.deepEqual(flags("Plain"), ["no", "no", "no"])
    })

    it("turns a flag on when either of its names does", () => {
      assert.deepEqual(flags("Both"), ["yes", "no", "no"])
    })

    it("keeps the short names out of the package", () => {
      for(const name of ["Push", "Flat", "Off", "Both"]) {
        const item = find(items, name)

        for(const short of ["pushdown", "flat", "customLayout"])
          assert.equal(short in item, false, `${name} ${short}`)
      }
    })

    it("writes a button as vertical and its toolbar as horizontal", () => {
      assert.equal(find(items, "Plain").orientation, "1")
      assert.equal(find(items, "Push").orientation, "1")
      assert.equal(find(items, "Bar").orientation, "0")
    })

    it("builds a button that carries a buttonColor", () => {
      assert.ok(find(items, "Tinted"))
    })

    it("fails the build on a short name that is neither yes nor no", async() => {
      const dir = path.join(tmpDir, "muddler-names-bad")

      await project(dir, "Bad", {"Bar": [{name: "Push", pushdown: "sometimes"}]})

      const bad = await muddy(dir, "--nerd")

      assert.notEqual(bad.code, 0)
      assert.match(bad.all, /Button 'Push' pushdown must be 'yes' or 'no'/)
    })
  })

  describe("a button with no toolbar", () => {
    // Mudlet draws a top-level folder as a toolbar of what is inside, and
    // nothing at all for a button at the top level.
    it("builds, and says Mudlet will not show it", async() => {
      const dir = path.join(tmpDir, "loose")

      await project(dir, "Loose", {
        "": [
          {name: "Alone", commandButtonDown: "look"},
          {name: "Bar", isFolder: "yes", children: [{name: "Housed"}]},
        ],
      })

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.match(built.all, /Button 'Alone' is not inside a toolbar/)
      assert.doesNotMatch(built.all, /Button 'Housed' is not inside a toolbar/)
      assert.doesNotMatch(built.all, /Button 'Bar' is not inside a toolbar/)

      const xml = await readFile(path.join(dir, "build", "Loose.xml"), "utf8")

      assert.ok(find(tree(xml), "Alone"))
    })

    it("is not said of a button in a directory, which is its toolbar", async() => {
      const dir = path.join(tmpDir, "housed")

      await project(dir, "Housed", {"Bar": [{name: "Look"}]})

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(built.all, /not inside a toolbar/)
    })
  })

  describe("a project with no buttons", () => {
    it("builds an empty ActionPackage and says nothing of buttons", async() => {
      const dir = path.join(tmpDir, "none")

      await writeJSON(path.join(dir, "mfile"), {package: "None", version: "1.0.0"})
      await writeJSON(
        path.join(dir, "src", "scripts", "scripts.json"),
        [{name: "S", script: "x = 1"}]
      )

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(built.all, /toolbar/)

      const xml = await readFile(path.join(dir, "build", "None.xml"), "utf8")

      assert.match(xml, /<ActionPackage\/>/)
      assert.match(xml, /<ScriptPackage>/)
    })
  })

  describe("a package Mudlet exported", () => {
    // Written the way Mudlet's own exporter and older versions of it do:
    // buttons and menus interleaved, the location its editor starts a button
    // with, a buttonColor element it no longer reads, and settings missing.
    let out
    let unpacked

    before(async() => {
      const action = (tag, attributes, name, fields, inner="") => [
        `<${tag} isActive="yes" isFolder="${tag === "ActionGroup" ? "yes" : "no"}"${attributes}>`,
        `<name>${name}</name><packageName></packageName><script>x = 1</script>`,
        ...Object.entries(fields).map(([k, v]) => `<${k}>${v}</${k}>`),
        inner,
        `</${tag}>`,
      ].join("\n")

      const full = {
        css: "", commandButtonUp: "", commandButtonDown: "", icon: "",
        orientation: 1, location: 1, posX: 0, posY: 0, mButtonState: 1,
        sizeX: 0, sizeY: 0, buttonColumn: 1, buttonFillerOffset: 0,
        buttonRotation: 0,
      }
      const flags = " isPushButton=\"no\" isFlatButton=\"no\" useCustomLayout=\"no\""

      const xml = [
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        "<!DOCTYPE MudletPackage>",
        "<MudletPackage version=\"1.001\">",
        "<ActionPackage>",
        action("ActionGroup", flags, "New toolbar", {...full, location: 3}, [
          action("Action", flags, "First", {...full, commandButtonDown: "one"}),
          action("ActionGroup", flags, "Submenu", full,
            action("Action", flags, "Inner", {...full, buttonColor: "#ff0000"})),
          action("Action", " isPushButton=\"yes\" isFlatButton=\"no\" useCustomLayout=\"no\"",
            "Second", {...full, commandButtonDown: "two", mButtonState: 2}),
        ].join("\n")),
        // An older package: no flags beyond the two every item has, and most
        // of the elements absent.
        action("ActionGroup", "", "Old toolbar", {orientation: 0, location: 0},
          action("Action", "", "Old button", {commandButtonDown: "old", buttonColumn: 0})),
        "</ActionPackage>",
        "</MudletPackage>",
      ].join("\n")

      const zip = new AdmZip()
      zip.addFile("Made.xml", Buffer.from(xml))
      zip.addFile("config.lua", Buffer.from("mpackage = [[Made]]\nversion = [[1.0.0]]\n"))

      const mpackage = path.join(tmpDir, "Made.mpackage")
      zip.writeZip(mpackage)

      out = path.join(tmpDir, "made-out")
      unpacked = await muddy("unpack", mpackage, out, "--no-helper")
      assert.equal(unpacked.code, 0, `unpack failed: ${unpacked.all}`)
    })

    it("unpacks its toolbars, with the location in words", async() => {
      const top = await readJSON(out, "src", "buttons", "buttons.json")

      assert.deepEqual(top.find(e => e.name === "New toolbar"), {
        name: "New toolbar",
        isActive: "yes",
        isFolder: "yes",
        orientation: "vertical",
        location: "right",
      })
    })

    it("keeps the location 1 that has no word, as the number", async() => {
      const bar = await readJSON(out, "src", "buttons", "New toolbar", "buttons.json")

      assert.equal(bar.find(e => e.name === "First").location, 1)
    })

    // A button is vertical unless it says otherwise, a menu or toolbar
    // horizontal, and only the one that differs is written down.
    it("leaves out the orientation a button or a menu starts with", async() => {
      const bar = await readJSON(out, "src", "buttons", "New toolbar", "buttons.json")

      assert.equal("orientation" in bar.find(e => e.name === "First"), false)
      assert.equal(bar.find(e => e.name === "Submenu").orientation, "vertical")
    })

    it("drops the buttonColor Mudlet no longer reads", async() => {
      const menu = await readJSON(
        out, "src", "buttons", "New toolbar", "Submenu", "buttons.json"
      )

      assert.equal("buttonColor" in menu[0], false)
      assert.equal(menu[0].name, "Inner")
    })

    // A folder comes back as a directory, as it does from DeMuddler. Where it
    // then builds among the buttons beside it is the build's to say.
    it("unpacks a menu as a directory of its own", async() => {
      const bar = await readJSON(out, "src", "buttons", "New toolbar", "buttons.json")
      const menu = await readJSON(
        out, "src", "buttons", "New toolbar", "Submenu", "buttons.json"
      )

      assert.deepEqual(menu.map(e => e.name), ["Inner"])
      assert.equal("children" in bar.find(e => e.name === "Submenu"), false)
      assert.deepEqual(
        bar.filter(e => e.isFolder !== "yes").map(e => e.name),
        ["First", "Second"]
      )

      const rebuilt = await muddy(out)
      assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

      const xml = await readFile(path.join(out, "build", "Made.xml"), "utf8")
      const names = [...xml.matchAll(/<name>([^<]*)<\/name>/g)].map(m => m[1])
      const at = names.indexOf("New toolbar")

      assert.deepEqual(
        names.slice(at, at + 5).sort(),
        ["First", "Inner", "New toolbar", "Second", "Submenu"]
      )
    })

    it("reads a push-down button and the state it was left in", async() => {
      const bar = await readJSON(out, "src", "buttons", "New toolbar", "buttons.json")
      const second = bar.find(e => e.name === "Second")

      assert.equal(second.isPushButton, "yes")
      assert.equal(second.mButtonState, "down")
      assert.equal(second.commandButtonDown, "two")
    })

    it("reads an older package that leaves settings out", async() => {
      const old = await readJSON(out, "src", "buttons", "Old toolbar", "buttons.json")

      assert.deepEqual(old, [{
        name: "Old button",
        isActive: "yes",
        isFolder: "no",
        commandButtonDown: "old",
        buttonColumn: 0,
      }])
    })

    it("rebuilds every button it unpacked", async() => {
      const rebuilt = await muddy(out)
      assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

      const items = tree(await readFile(path.join(out, "build", "Made.xml"), "utf8"))

      for(const name of ["First", "Inner", "Second", "Old button"])
        assert.ok(find(items, name), name)

      assert.equal(find(items, "New toolbar").location, "3")
      assert.equal(find(items, "First").location, "1")
      assert.equal(find(items, "Second").mButtonState, "2")
      assert.equal(find(items, "Old button").buttonColumn, "0")
      assert.deepEqual(find(items, "Submenu").children.map(i => i.name), ["Inner"])
    })
  })

  describe("a package with a setting no build would accept", () => {
    // Unpack keeps what it finds. The build is where the author is told.
    it("unpacks it as found, and the rebuild names it", async() => {
      const xml = [
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
        "<!DOCTYPE MudletPackage>",
        "<MudletPackage version=\"1.001\">",
        "<ActionPackage>",
        "<ActionGroup isActive=\"yes\" isFolder=\"yes\">",
        "<name>Bar</name><script></script>",
        "<Action isActive=\"yes\" isFolder=\"no\">",
        "<name>Odd</name><script>x = 1</script>",
        "<orientation>sideways</orientation><location>9</location>",
        "</Action>",
        "</ActionGroup>",
        "</ActionPackage>",
        "</MudletPackage>",
      ].join("\n")

      const zip = new AdmZip()
      zip.addFile("Odd.xml", Buffer.from(xml))
      zip.addFile("config.lua", Buffer.from("mpackage = [[Odd]]\nversion = [[1.0.0]]\n"))

      const mpackage = path.join(tmpDir, "Odd.mpackage")
      zip.writeZip(mpackage)

      const out = path.join(tmpDir, "odd-out")
      const unpacked = await muddy("unpack", mpackage, out, "--no-helper")
      assert.equal(unpacked.code, 0, `unpack failed: ${unpacked.all}`)

      const [odd] = await readJSON(out, "src", "buttons", "Bar", "buttons.json")

      assert.equal(odd.orientation, "sideways")
      assert.equal(odd.location, 9)

      const rebuilt = await muddy(out, "--nerd")

      assert.match(rebuilt.all, /Button 'Odd' (orientation|location) must be one of/)
    })
  })

  describe("builds that must fail", () => {
    const failures = [
      ["location-word", {location: "bottom"}, /Button 'B' location must be one of "top", "left", "right", "floating"/],
      ["location-number", {location: 5}, /Button 'B' location must be one of/],
      ["orientation", {orientation: "diagonal"}, /Button 'B' orientation must be one of "horizontal", "vertical"/],
      ["rotation-degrees", {buttonRotation: 90}, /Button 'B' buttonRotation must be one of "none", "left", "right"/],
      ["state", {mButtonState: 0}, /Button 'B' mButtonState must be one of "up", "down"/],
      ["columns-high", {buttonColumn: 100}, /Button 'B' buttonColumn must be a whole number from 0 to 99/],
      ["columns-negative", {buttonColumn: -1}, /Button 'B' buttonColumn must be a whole number from 0 to 99/],
      ["columns-fraction", {buttonColumn: 1.5}, /Button 'B' buttonColumn must be a whole number/],
      ["size-negative", {sizeX: -1}, /Button 'B' sizeX must be a whole number of 0 or more/],
      ["position-word", {posX: "left"}, /Button 'B' posX must be a whole number/],
      ["flag-word", {isPushButton: "maybe"}, /Button 'B' isPushButton must be 'yes' or 'no'/],
      ["command-number", {commandButtonDown: 5}, /Button 'B' commandButtonDown must be text/],
      ["css-list", {css: ["a", "b"]}, /Button 'B' css must be text/],
    ]

    for(const [name, fields, reason] of failures) {
      it(`fails on ${name}, and writes no package`, async() => {
        const dir = path.join(tmpDir, `bad-${name}`)

        await project(dir, "Bad", {"Bar": [{name: "B", ...fields}]})

        // The failure's own words are only printed in nerd mode.
        const built = await muddy(dir, "--nerd")

        assert.match(built.all, reason)
        await assert.rejects(
          readFile(path.join(dir, "build", "Bad.mpackage")),
          {code: "ENOENT"}
        )
      })
    }

    it("fails on a bad button inside a menu inside a toolbar", async() => {
      const dir = path.join(tmpDir, "bad-nested")

      await project(dir, "Bad", {
        "": [{
          name: "Bar", isFolder: "yes",
          children: [{
            name: "Menu", isFolder: "yes",
            children: [{name: "Fine"}, {name: "Deep", location: "nowhere"}],
          }],
        }],
      })

      const built = await muddy(dir, "--nerd")

      assert.match(built.all, /Button 'Deep' location must be one of/)
    })

    it("fails on a bad setting declared for a directory's toolbar", async() => {
      const dir = path.join(tmpDir, "bad-declared")

      await project(dir, "Bad", {
        "": [{name: "Bar", isFolder: "yes", orientation: "upright"}],
        "Bar": [{name: "Fine"}],
      })

      const built = await muddy(dir, "--nerd")

      assert.match(built.all, /Button 'Bar' orientation must be one of/)
    })
  })

  describe("--add button", () => {
    let dir
    const jsonFile = () => path.join(dir, "src", "buttons", "buttons.json")

    before(async() => {
      dir = path.join(tmpDir, "add")

      await writeJSON(path.join(dir, "mfile"), {package: "Add", version: "1.0.0"})
      await mkdir(path.join(dir, "src"), {recursive: true})
    })

    // Mudlet shows nothing for a button with no toolbar, so the first button
    // comes with one, as it does in Mudlet's own editor.
    it("gives a project's first button a toolbar to sit on", async() => {
      const added = await muddy(dir, "--add", "button", "--name", "Heal me")
      assert.equal(added.code, 0, added.all)

      assert.deepEqual(await readJSON(jsonFile()), [{
        name: "Toolbar",
        isActive: "yes",
        isFolder: "yes",
        children: [{
          name: "Heal me",
          isActive: "yes",
          isFolder: "no",
          commandButtonDown: "",
          commandButtonUp: "",
          isPushButton: "no",
          icon: "",
          css: "",
        }],
      }])
    })

    it("creates the button's Lua file beside the JSON", async() => {
      const files = await readdir(path.join(dir, "src", "buttons"))

      assert.deepEqual(files.sort(), ["Heal_me.lua", "buttons.json"])
    })

    it("puts the next button on the same toolbar", async() => {
      const added = await muddy(dir, "--add", "button", "--name", "Flee")
      assert.equal(added.code, 0, added.all)

      const entries = await readJSON(jsonFile())

      assert.equal(entries.length, 1)
      assert.deepEqual(entries[0].children.map(e => e.name), ["Heal me", "Flee"])
    })

    it("names a button it was given no name for", async() => {
      await muddy(dir, "--add", "button")
      await muddy(dir, "--add", "button")

      const [toolbar] = await readJSON(jsonFile())

      assert.deepEqual(
        toolbar.children.map(e => e.name),
        ["Heal me", "Flee", "new_button_1", "new_button_2"]
      )
    })

    it("refuses a name the toolbar already has", async() => {
      const added = await muddy(dir, "--add", "button", "--name", "Flee")

      assert.notEqual(added.code, 0)
      assert.match(added.all, /A button named 'Flee' already exists/)

      const [toolbar] = await readJSON(jsonFile())

      assert.equal(toolbar.children.filter(e => e.name === "Flee").length, 1)
    })

    it("builds what it added, with nothing to warn about", async() => {
      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(built.all, /not inside a toolbar|does not exist/)

      const items = tree(await readFile(path.join(dir, "build", "Add.xml"), "utf8"))

      assert.deepEqual(items.map(i => [i.tag, i.name]), [["ActionGroup", "Toolbar"]])
      assert.deepEqual(
        items[0].children.map(i => i.name),
        ["Heal me", "Flee", "new_button_1", "new_button_2"]
      )
    })

    it("uses a toolbar the project already has", async() => {
      const other = path.join(tmpDir, "add-existing")

      await writeJSON(path.join(other, "mfile"), {package: "Add", version: "1.0.0"})
      await writeJSON(path.join(other, "src", "buttons", "buttons.json"), [
        {name: "Loose", isFolder: "no", script: "x = 1"},
        {name: "Mine", isFolder: "yes", location: "left"},
        {name: "Second bar", isFolder: "yes", children: []},
      ])

      const added = await muddy(other, "--add", "button", "--name", "New")
      assert.equal(added.code, 0, added.all)

      const entries = await readJSON(other, "src", "buttons", "buttons.json")

      assert.deepEqual(entries.map(e => e.name), ["Loose", "Mine", "Second bar"])
      assert.deepEqual(entries[1].children.map(e => e.name), ["New"])
      assert.equal(entries[1].location, "left")
      assert.deepEqual(entries[2].children, [])
    })

    it("is listed among the types --add takes", async() => {
      const refused = await muddy(dir, "--add", "buton")

      assert.notEqual(refused.code, 0)
      assert.match(refused.all, /Valid types: alias, button, key, script, timer, trigger/)
    })
  })

  describe("--add button, where the toolbar is a directory", () => {
    // A directory under src/buttons is a toolbar too, and it is the one
    // `--generate` makes. Regression: only a folder in the top JSON counted,
    // so a generated project's next button got a second toolbar.
    const mfile = (dir, pkg) =>
      writeJSON(path.join(dir, "mfile"), {package: pkg, version: "1.0.0"})
    const buttons = (dir, ...parts) =>
      path.join(dir, "src", "buttons", ...parts, "buttons.json")

    it("puts a button on the toolbar --generate made", async() => {
      const cwd = path.join(tmpDir, "add-gen")
      await mkdir(cwd, {recursive: true})

      const code = await generate(cwd, [
        "Gen", "", "Tester", "",
        "n", "n", "n", "n", "n",
        "y",
        "n", "y",
      ])
      assert.equal(code, 0)

      const dir = path.join(cwd, "Gen")
      const added = await muddy(dir, "--add", "button", "--name", "Heal me")
      assert.equal(added.code, 0, added.all)
      assert.match(added.all, /Added .*Heal me.* to the toolbar .*Gen/)

      assert.deepEqual(
        (await readJSON(buttons(dir, "Gen"))).map(d => d.name),
        ["Look", "Hello", "Heal me"]
      )
      assert.equal(await exists(buttons(dir)), false)

      const files = await readdir(path.join(dir, "src", "buttons", "Gen"))
      assert.ok(files.includes("Heal_me.lua"))
      assert.deepEqual(await readdir(path.join(dir, "src", "buttons")), ["Gen"])

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(built.all, /not inside a toolbar|does not exist/)

      const items = tree(await readFile(path.join(dir, "build", "Gen.xml"), "utf8"))

      assert.deepEqual(items.map(i => [i.tag, i.name]), [["ActionGroup", "Gen"]])
      assert.deepEqual(
        find(items, "Gen").children.map(i => i.name),
        ["Look", "Hello", "Heal me"]
      )
    })

    it("refuses a name that directory's toolbar already has", async() => {
      const dir = path.join(tmpDir, "add-gen", "Gen")
      const again = await muddy(dir, "--add", "button", "--name", "Look")

      assert.notEqual(again.code, 0)
      assert.match(again.all, /A button named 'Look' already exists in .*Gen.buttons\.json/)
    })

    it("names a button from what that toolbar already holds", async() => {
      const dir = path.join(tmpDir, "add-gen", "Gen")

      assert.equal((await muddy(dir, "--add", "button")).code, 0)
      assert.equal((await muddy(dir, "--add", "button")).code, 0)
      assert.deepEqual(
        (await readJSON(buttons(dir, "Gen"))).map(d => d.name).slice(-2),
        ["new_button_1", "new_button_2"]
      )
    })

    it("takes the first directory by name when there are several", async() => {
      const dir = path.join(tmpDir, "add-several")

      await project(dir, "Several", {
        "Zulu": [{name: "z"}], "Alpha": [{name: "a"}], "Mike": [{name: "m"}],
      })

      const added = await muddy(dir, "--add", "button", "--name", "New")
      assert.equal(added.code, 0, added.all)

      assert.deepEqual((await readJSON(buttons(dir, "Alpha"))).map(d => d.name), ["a", "New"])
      assert.deepEqual((await readJSON(buttons(dir, "Zulu"))).map(d => d.name), ["z"])
      assert.equal(await exists(buttons(dir)), false)
    })

    it("prefers a toolbar in the top JSON, which a build puts first", async() => {
      const dir = path.join(tmpDir, "add-both")

      await project(dir, "Both", {
        "": [{name: "Listed", isFolder: "yes", children: []}],
        "Alpha": [{name: "a"}],
      })

      assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
      assert.deepEqual((await readJSON(buttons(dir)))[0].children.map(d => d.name), ["New"])
      assert.deepEqual((await readJSON(buttons(dir, "Alpha"))).map(d => d.name), ["a"])
    })

    it("takes a toolbar written with isFolder: true", async() => {
      const dir = path.join(tmpDir, "add-true")

      await mfile(dir, "True")
      await writeJSON(buttons(dir), [{name: "Bar", isFolder: true, children: [{name: "Old"}]}])

      assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)

      const top = await readJSON(buttons(dir))

      assert.equal(top.length, 1)
      assert.deepEqual(top[0].children.map(d => d.name), ["Old", "New"])
    })

    it("does not take a loose button in the top JSON for a toolbar", async() => {
      const dir = path.join(tmpDir, "add-loose")

      await project(dir, "Loose", {"": [{name: "Alone"}], "Alpha": [{name: "a"}]})

      assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
      assert.deepEqual((await readJSON(buttons(dir))).map(d => d.name), ["Alone"])
      assert.deepEqual((await readJSON(buttons(dir, "Alpha"))).map(d => d.name), ["a", "New"])
    })

    it("does not take a directory with no buttons.json of its own", async() => {
      const dir = path.join(tmpDir, "add-deep")

      await project(dir, "Deep", {"Outer/Inner": [{name: "deep"}]})

      assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
      assert.deepEqual((await readJSON(buttons(dir))).map(d => d.name), ["Toolbar"])
      assert.deepEqual((await readJSON(buttons(dir, "Outer", "Inner"))).map(d => d.name), ["deep"])
    })

    // A toolbar with settings of its own unpacks to both: the settings in the
    // top JSON, the buttons in a directory of its name. A build makes one
    // toolbar of the two. Regression: the button went into the top JSON's
    // entry, and only the names there were checked, so a second `Look` built.
    describe("a toolbar with settings in the top JSON and buttons in a directory", () => {
      const both = (dir, pkg, inline = undefined) => project(dir, pkg, {
        "": [{name: "Bar", isFolder: "yes", location: "right", ...inline && {children: inline}}],
        "Bar": [{name: "Look", commandButtonDown: "look"}],
      })

      it("puts the button with the toolbar's others, in the directory", async() => {
        const dir = path.join(tmpDir, "add-split")
        await both(dir, "Split")

        const top = await readJSON(buttons(dir))
        const added = await muddy(dir, "--add", "button", "--name", "Heal")
        assert.equal(added.code, 0, added.all)
        assert.match(added.all, /Added .*Heal.* to the toolbar .*Bar.* in .*Bar.buttons\.json/)

        assert.deepEqual((await readJSON(buttons(dir, "Bar"))).map(d => d.name), ["Look", "Heal"])
        assert.deepEqual(await readJSON(buttons(dir)), top)
        assert.equal("children" in top[0], false)
        assert.ok((await readdir(path.join(dir, "src", "buttons", "Bar"))).includes("Heal.lua"))

        const built = await muddy(dir)
        assert.equal(built.code, 0, `build failed: ${built.all}`)

        const items = tree(await readFile(path.join(dir, "build", "Split.xml"), "utf8"))

        assert.deepEqual(items.map(i => i.name), ["Bar"])
        assert.deepEqual(find(items, "Bar").children.map(i => i.name), ["Look", "Heal"])
        assert.equal(find(items, "Bar").location, "3")
      })

      it("refuses a name the directory already has", async() => {
        const dir = path.join(tmpDir, "add-split")
        const again = await muddy(dir, "--add", "button", "--name", "Look")

        assert.notEqual(again.code, 0)
        assert.match(again.all, /A button named 'Look' already exists in .*Bar.buttons\.json/)
        assert.deepEqual((await readJSON(buttons(dir, "Bar"))).map(d => d.name), ["Look", "Heal"])
        assert.deepEqual((await readJSON(buttons(dir)))[0].children, undefined)
      })

      it("refuses a name the top JSON's entry already has, and says where", async() => {
        const dir = path.join(tmpDir, "add-split-inline")
        await both(dir, "Inline", [{name: "Kept"}])

        const again = await muddy(dir, "--add", "button", "--name", "Kept")

        assert.notEqual(again.code, 0)
        assert.match(again.all, /A button named 'Kept' already exists in src.buttons.buttons\.json/)
        assert.deepEqual((await readJSON(buttons(dir, "Bar"))).map(d => d.name), ["Look"])
      })

      it("picks a name neither place has", async() => {
        const dir = path.join(tmpDir, "add-split-names")

        await project(dir, "Names", {
          "": [{name: "Bar", isFolder: "yes", location: "right", children: [{name: "new_button_1"}]}],
          "Bar": [{name: "new_button_2"}],
        })

        assert.equal((await muddy(dir, "--add", "button")).code, 0)
        assert.deepEqual(
          (await readJSON(buttons(dir, "Bar"))).map(d => d.name),
          ["new_button_2", "new_button_3"]
        )
        assert.deepEqual(
          (await readJSON(buttons(dir)))[0].children.map(d => d.name),
          ["new_button_1"]
        )
      })

      it("keeps to the top JSON when the directory of that name holds no buttons.json", async() => {
        const dir = path.join(tmpDir, "add-split-empty")

        await project(dir, "Empty", {"": [{name: "Bar", isFolder: "yes"}]})
        await mkdir(path.join(dir, "src", "buttons", "Bar"), {recursive: true})

        assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
        assert.deepEqual((await readJSON(buttons(dir)))[0].children.map(d => d.name), ["New"])
        assert.equal(await exists(buttons(dir, "Bar")), false)
      })

      it("keeps to the top JSON for a toolbar no directory can be named after", async() => {
        const dir = path.join(tmpDir, "add-split-name")

        await project(dir, "Slash", {"": [{name: "Combat/Healing", isFolder: "yes"}]})

        assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
        assert.deepEqual((await readJSON(buttons(dir)))[0].children.map(d => d.name), ["New"])
      })

      // "." would name the top JSON's own directory, and so the top JSON.
      it("does not take the top JSON for the directory of a toolbar named '.'", async() => {
        const dir = path.join(tmpDir, "add-split-dot")

        await project(dir, "Dot", {"": [{name: ".", isFolder: "yes"}]})

        assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)

        const top = await readJSON(buttons(dir))

        assert.deepEqual(top.map(d => d.name), ["."])
        assert.deepEqual(top[0].children.map(d => d.name), ["New"])
      })

      it("uses the listed toolbar's own directory, not the first by name", async() => {
        const dir = path.join(tmpDir, "add-split-own")

        await project(dir, "Own", {
          "": [{name: "Zulu", isFolder: "yes", location: "right"}],
          "Alpha": [{name: "a"}],
          "Zulu": [{name: "z"}],
        })

        assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
        assert.deepEqual((await readJSON(buttons(dir, "Zulu"))).map(d => d.name), ["z", "New"])
        assert.deepEqual((await readJSON(buttons(dir, "Alpha"))).map(d => d.name), ["a"])
      })

      // The layout unpack itself writes for such a toolbar.
      it("adds to what unpack wrote without doubling a name", async() => {
        const dir = path.join(tmpDir, "add-split-unpack")
        const out = path.join(tmpDir, "add-split-unpacked")

        await both(dir, "Round")
        assert.equal((await muddy(dir)).code, 0)

        const unpacked = await muddy(
          "unpack", path.join(dir, "build", "Round.mpackage"), out, "--no-helper"
        )
        assert.equal(unpacked.code, 0, unpacked.all)

        assert.notEqual((await muddy(out, "--add", "button", "--name", "Look")).code, 0)
        assert.equal((await muddy(out, "--add", "button", "--name", "Heal")).code, 0)

        const rebuilt = await muddy(out)
        assert.equal(rebuilt.code, 0, `rebuild failed: ${rebuilt.all}`)

        const items = tree(await readFile(path.join(out, "build", "Round.xml"), "utf8"))

        assert.deepEqual(find(items, "Bar").children.map(i => i.name), ["Look", "Heal"])
      })
    })

    it("still makes a toolbar when the project has none of either kind", async() => {
      const dir = path.join(tmpDir, "add-none")

      await mfile(dir, "None")
      await mkdir(path.join(dir, "src"), {recursive: true})

      assert.equal((await muddy(dir, "--add", "button", "--name", "New")).code, 0)
      assert.deepEqual((await readJSON(buttons(dir))).map(d => d.name), ["Toolbar"])
    })
  })

  describe("--generate with example buttons", () => {
    it("makes a toolbar of buttons that builds without a warning", async() => {
      const cwd = path.join(tmpDir, "gen")
      await mkdir(cwd, {recursive: true})

      const code = await generate(cwd, [
        "Gen", "", "Tester", "", // name, version, author, title
        "n", "n", "n", "n", "n", // scripts, aliases, triggers, keys, timers
        "y",                     // buttons
        "n", "y",                // gitignore, confirm
      ])
      assert.equal(code, 0)

      const dir = path.join(cwd, "Gen")
      const definitions = await readJSON(dir, "src", "buttons", "Gen", "buttons.json")

      assert.deepEqual(definitions.map(d => d.name), ["Look", "Hello"])

      const built = await muddy(dir)
      assert.equal(built.code, 0, `build failed: ${built.all}`)
      assert.doesNotMatch(built.all, /not inside a toolbar|does not exist/)

      const items = tree(await readFile(path.join(dir, "build", "Gen.xml"), "utf8"))

      assert.deepEqual(items.map(i => [i.tag, i.name]), [["ActionGroup", "Gen"]])
      assert.equal(find(items, "Look").commandButtonDown, "look")
      assert.match(find(items, "Hello").script, /Hello from Gen!/)
    })

    it("makes no buttons unless asked", async() => {
      const cwd = path.join(tmpDir, "gen-none")
      await mkdir(cwd, {recursive: true})

      const code = await generate(cwd, ["Plain", "", "Tester", "", "", "", "", "", "", "", "n", "y"])
      assert.equal(code, 0)

      await assert.rejects(
        readdir(path.join(cwd, "Plain", "src", "buttons")),
        {code: "ENOENT"}
      )
    })
  })
})
