import {after, before, describe, it} from "node:test"
import assert from "node:assert/strict"
import {execFile, spawn, spawnSync} from "node:child_process"
import {createHash} from "node:crypto"
import {access, cp, mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises"
import {promisify} from "node:util"
import path from "node:path"
import os from "node:os"
import process from "node:process"
import {fileURLToPath} from "node:url"
import AdmZip from "adm-zip"

const exec = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.resolve(__dirname, "../../src/cli.js")

const MANIFEST = "META-INF/manifest.json"
const SIGNATURE = "META-INF/signature.sig"

// Signing is done by OpenSSH's ssh-keygen, so these tests need it installed.
// The probe asks about a file that is not there, which ends at once on every
// platform. Asking for help does not: on Windows it waits for input.
const noSshKeygen = spawnSync(
  "ssh-keygen",
  ["-l", "-f", path.join(os.tmpdir(), "muddy-no-such-key")],
  {stdio: "ignore", timeout: 10000}
).error?.code === "ENOENT" && "ssh-keygen is not installed"

// Nothing here may reach a real agent or pop up a passphrase prompt.
const env = {...process.env, SSH_ASKPASS_REQUIRE: "never"}
delete env.SSH_AUTH_SOCK

// Stands in for the network: answers each address in MUDDY_TEST_PAGES with the
// page given for it, and fails the way a missing host does for any other. Like
// a server, it answers a redirect with the redirect and follows nothing. A
// page marked endless never stops sending.
const WEB = `data:text/javascript,${encodeURIComponent(`
  const pages = JSON.parse(process.env.MUDDY_TEST_PAGES)
  const chunk = new TextEncoder().encode("x".repeat(65536))

  globalThis.fetch = async(address, options) => {
    const page = pages[String(address)]

    if(options?.redirect !== "manual")
      throw new TypeError("This stand-in follows no redirects.")

    if(!page)
      throw new TypeError("fetch failed", {cause: new Error("getaddrinfo ENOTFOUND")})

    const body = page.endless
      ? new ReadableStream({pull: controller => controller.enqueue(chunk)})
      : page.body ?? ""

    return new Response(body, {status: page.status ?? 200, headers: page.headers})
  }
`)}`

/**
 * Runs the CLI and returns its exit code and everything it printed, with
 * colour codes removed.
 *
 * @param {string[]} args - CLI arguments
 * @param {Record<string, {body?: string, status?: number, headers?: Record<string, string>, endless?: boolean}>} [pages] - What the web answers, by address. Given, the CLI reaches no real network
 * @returns {Promise<{code: number, output: string}>}
 */
async function run(args, pages) {
  const plain = text => (text ?? "").replace(/\x1b\[[0-9;]*m/g, "")
  const web = pages ? ["--import", WEB] : []

  try {
    const {stdout, stderr} = await exec("node", [...web, CLI, ...args], {
      env: {...env, MUDDY_TEST_PAGES: JSON.stringify(pages ?? {})},
    })

    return {code: 0, output: plain(stdout) + plain(stderr)}
  } catch(err) {
    return {code: err.code ?? 1, output: plain(err.stdout) + plain(err.stderr)}
  }
}

const exists = file => access(file).then(() => true, () => false)
const sha256 = data => createHash("sha256").update(data).digest("hex")

/**
 * Lists an archive's files by path, leaving directory entries out.
 *
 * @param {string} file - Path to the archive
 * @returns {Map<string, Buffer>} Contents by path
 */
function contentsOf(file) {
  return new Map(
    new AdmZip(file).getEntries()
      .filter(entry => !entry.isDirectory)
      .map(entry => [entry.entryName, entry.getData()])
  )
}

describe("package signing", {skip: noSshKeygen}, () => {
  let tmpDir
  let project
  let key
  let otherKey
  let fingerprint
  let signed

  /**
   * Makes an SSH key with no passphrase.
   *
   * @param {string} name - File name for the key
   * @returns {Promise<string>} Path to the private key
   */
  async function makeKey(name) {
    const file = path.join(tmpDir, name)
    await exec("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", file])

    return file
  }

  /**
   * Reads a key's fingerprint the way an author would.
   *
   * @param {string} file - Path to the key
   * @returns {Promise<string>} The fingerprint, with its SHA256: prefix
   */
  async function fingerprintOf(file) {
    const {stdout} = await exec("ssh-keygen", ["-l", "-E", "sha256", "-f", `${file}.pub`])

    return stdout.split(" ")[1]
  }

  /**
   * Signs bytes the way muddy does, for building packages muddy would not.
   *
   * @param {Buffer|string} data - The bytes to sign
   * @param {string} keyFile - Path to the signing key
   * @param {string} [namespace] - What the signature is for
   * @returns {Promise<Buffer>} The armored signature
   */
  async function signWith(data, keyFile, namespace="mpackage") {
    const dir = await mkdtemp(path.join(tmpDir, "sign-"))
    const file = path.join(dir, "manifest.json")

    await writeFile(file, data)
    await exec("ssh-keygen", ["-Y", "sign", "-f", keyFile, "-n", namespace, file])

    return await readFile(`${file}.sig`)
  }

  /**
   * Writes a project with a script, an icon and nested resources.
   *
   * @param {string} name - Package and directory name
   * @returns {Promise<string>} Path to the project
   */
  async function makeProject(name) {
    const dir = path.join(tmpDir, name)

    await mkdir(path.join(dir, "src", "scripts"), {recursive: true})
    await mkdir(path.join(dir, "src", "resources", "sounds"), {recursive: true})
    await writeFile(
      path.join(dir, "mfile"),
      JSON.stringify({package: name, version: "1.0.0", icon: "icon.png"}) + "\n"
    )
    await writeFile(path.join(dir, "src", "scripts", "scripts.json"), "[{\"name\":\"S\"}]\n")
    await writeFile(path.join(dir, "src", "scripts", "S.lua"), "x = 1\n")
    await writeFile(path.join(dir, "src", "resources", "icon.png"), "not really a png")
    await writeFile(path.join(dir, "src", "resources", "sounds", "ding.txt"), "ding\n")

    return dir
  }

  /**
   * Copies the signed package and changes the copy.
   *
   * @param {string} name - A name for the copy
   * @param {(zip: AdmZip) => void|Promise<void>} change - Alters the archive
   * @returns {Promise<string>} Path to the altered package
   */
  async function tampered(name, change) {
    const file = path.join(tmpDir, `${name}.mpackage`)
    const zip = new AdmZip(signed)

    await change(zip)
    zip.writeZip(file)

    return file
  }

  before(async() => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "muddy-sign-"))
    key = await makeKey("publisher")
    otherKey = await makeKey("someone-else")
    fingerprint = await fingerprintOf(key)
    project = await makeProject("Signed")

    const {code, output} = await run([project, "--sign", key])
    assert.equal(code, 0, output)

    signed = path.join(project, "build", "Signed.mpackage")
  })

  after(async() => {
    await rm(tmpDir, {recursive: true, force: true})
  })

  describe("muddy --sign", () => {
    it("appears in --help output", async() => {
      const {output} = await run(["--help"])
      assert.match(output, /--sign <key>/)
      assert.match(output, /--public-key-url <url>/)
    })

    it("adds a manifest and a signature, and nothing else, to META-INF/", () => {
      const meta = [...contentsOf(signed).keys()].filter(n => n.startsWith("META-INF/"))

      assert.deepEqual(meta.sort(), [MANIFEST, SIGNATURE])
    })

    it("lists every other file in the package with its SHA-256", () => {
      const contents = contentsOf(signed)
      const manifest = JSON.parse(contents.get(MANIFEST).toString("utf8"))
      const expected = Object.fromEntries(
        [...contents]
          .filter(([name]) => !name.startsWith("META-INF/"))
          .map(([name, data]) => [name, sha256(data)])
      )

      assert.equal(manifest.version, 1)
      assert.equal(manifest.package, "Signed")
      assert.equal(manifest.algorithm, "sha256")
      assert.deepEqual(manifest.files, expected)
    })

    it("covers the icon in its dot-folder and nested resources", () => {
      const manifest = JSON.parse(contentsOf(signed).get(MANIFEST).toString("utf8"))
      const names = Object.keys(manifest.files)

      for(const name of [".mudlet/Icon/icon.png", "sounds/ding.txt", "Signed.xml", "config.lua"])
        assert.ok(names.includes(name), `${name} should be listed in ${names}`)
    })

    it("writes manifest paths sorted, with forward slashes", () => {
      const manifest = JSON.parse(contentsOf(signed).get(MANIFEST).toString("utf8"))
      const names = Object.keys(manifest.files)

      assert.deepEqual(names, names.toSorted())
      assert.ok(names.every(name => !name.includes("\\")), names.join(", "))
    })

    it("names the signing key's fingerprint in the build output", async() => {
      const dir = await makeProject("Announced")
      const {code, output} = await run([dir, "--sign", key])

      assert.equal(code, 0, output)
      assert.ok(output.includes(fingerprint), output)
    })

    it("leaves a build without --sign unsigned", async() => {
      const dir = await makeProject("Plain")
      const {code, output} = await run([dir])

      assert.equal(code, 0, output)

      const names = [...contentsOf(path.join(dir, "build", "Plain.mpackage")).keys()]
      assert.ok(names.every(name => !name.startsWith("META-INF/")), names.join(", "))
    })

    it("fails without building when the key file does not exist", async() => {
      const dir = await makeProject("NoKey")
      const {code, output} = await run([dir, "--sign", path.join(tmpDir, "no-such-key")])

      assert.notEqual(code, 0, output)
      assert.match(output, /No such key file/)
      assert.equal(await exists(path.join(dir, "build", "NoKey.mpackage")), false)
    })

    it("fails without building when the file is not a key", async() => {
      const dir = await makeProject("NotAKey")
      const {code, output} = await run([dir, "--sign", path.join(dir, "mfile")])

      assert.notEqual(code, 0, output)
      assert.match(output, /is not an SSH key/)
      assert.equal(await exists(path.join(dir, "build", "NotAKey.mpackage")), false)
    })

    it("fails without a package when the signing itself fails", async() => {
      // A public key with no private half beside it and no agent holding it
      // reads as a key, and cannot sign.
      const dir = await makeProject("CannotSign")
      const lone = path.join(await mkdtemp(path.join(tmpDir, "lone-")), "only.pub")

      await cp(`${key}.pub`, lone)

      const {code, output} = await run([dir, "--sign", lone])

      assert.notEqual(code, 0, output)
      assert.match(output, /could not sign the package/)
      assert.equal(await exists(path.join(dir, "build", "CannotSign.mpackage")), false)
    })

    it("fails when the resources already hold a META-INF/", async() => {
      const dir = await makeProject("Reserved")

      await mkdir(path.join(dir, "src", "resources", "META-INF"))
      await writeFile(path.join(dir, "src", "resources", "META-INF", "manifest.json"), "{}\n")

      const {code, output} = await run([dir, "--sign", key])

      assert.notEqual(code, 0, output)
      assert.match(output, /already contains a META-INF\/ folder/)
    })

    it("packs a META-INF/ from the resources as it is, with a warning, when not signing", async() => {
      const dir = await makeProject("Carried")

      await mkdir(path.join(dir, "src", "resources", "META-INF"))
      await writeFile(path.join(dir, "src", "resources", "META-INF", "manifest.json"), "{}\n")

      const {code, output} = await run([dir])

      assert.equal(code, 0, output)
      assert.match(output, /Consider removing it/)
      assert.equal(
        contentsOf(path.join(dir, "build", "Carried.mpackage")).get(MANIFEST).toString("utf8"),
        "{}\n"
      )
    })

    it("records the public key's address in the manifest when given one", async() => {
      const dir = await makeProject("Named")
      const url = "https://example.org/keys.pub"
      const {code, output} = await run([dir, "--sign", key, "--public-key-url", url])

      assert.equal(code, 0, output)
      assert.match(output, /Naming https:\/\/example\.org\/keys\.pub as where that key is published/)

      const file = path.join(dir, "build", "Named.mpackage")
      const manifest = JSON.parse(contentsOf(file).get(MANIFEST).toString("utf8"))

      assert.equal(manifest.publicKeyUrl, url)
    })

    it("leaves the address out of the manifest when none is given", () => {
      const manifest = JSON.parse(contentsOf(signed).get(MANIFEST).toString("utf8"))

      assert.ok(!Object.hasOwn(manifest, "publicKeyUrl"), JSON.stringify(manifest))
    })

    it("fails without building when the address is not an https:// address", async() => {
      for(const value of ["keys/publisher.pub", "http://example.org/keys.pub", "https://exa mple.org/k"]) {
        const dir = await makeProject(`BadUrl${value.length}`)
        const {code, output} = await run([dir, "--sign", key, "--public-key-url", value])

        assert.notEqual(code, 0, output)
        assert.match(output, /is not an https:\/\/ address/)
        assert.ok(!await exists(path.join(dir, "build")), `${value} should not build`)
      }
    })

    it("builds unsigned, with a warning, when given an address and no key", async() => {
      const dir = await makeProject("Unkeyed")
      const {code, output} = await run([dir, "--public-key-url", "https://example.org/keys.pub"])

      assert.equal(code, 0, output)
      assert.match(output, /has no effect without --sign/)

      const names = [...contentsOf(path.join(dir, "build", "Unkeyed.mpackage")).keys()]
      assert.ok(names.every(name => !name.startsWith("META-INF/")), names.join(", "))
    })

    it("does not sign in watch mode, and says so", async() => {
      const dir = await makeProject("Watched")
      const output = await new Promise((resolve, reject) => {
        const child = spawn("node", [CLI, "-w", dir, "--sign", key], {
          env, stdio: ["pipe", "pipe", "pipe"],
        })
        let text = ""
        let sent = false

        const timer = setTimeout(() => {
          child.kill("SIGKILL")
          reject(new Error(`watch did not exit:\n${text}`))
        }, 10000)

        const onData = data => {
          text += data

          // The first build has written the package; watching starts after it.
          if(!sent && /\.mpackage/.test(text)) {
            sent = true
            setTimeout(() => child.stdin.write("q"), 300)
          }
        }

        child.stdout.on("data", onData)
        child.stderr.on("data", onData)
        child.on("close", () => {
          clearTimeout(timer)
          resolve(text)
        })
      })

      assert.match(output, /Watch mode builds are not signed/)

      const names = [...contentsOf(path.join(dir, "build", "Watched.mpackage")).keys()]
      assert.ok(names.every(name => !name.startsWith("META-INF/")), names.join(", "))
    })
  })

  describe("muddy verify", () => {
    it("passes a signed package when given the publisher's fingerprint", async() => {
      const {code, output} = await run(["verify", signed, "--fingerprint", fingerprint])

      assert.equal(code, 0, output)
      assert.match(output, /Signed\.mpackage is verified\./)
    })

    it("accepts the fingerprint without its SHA256: prefix", async() => {
      const bare = fingerprint.replace(/^SHA256:/, "")
      const {code, output} = await run(["verify", signed, "--fingerprint", bare])

      assert.equal(code, 0, output)
    })

    it("fails when no fingerprint is given, and reports who signed", async() => {
      const {code, output} = await run(["verify", signed])

      assert.notEqual(code, 0, output)
      assert.ok(output.includes(fingerprint), output)
      assert.match(output, /The signature matches the manifest/)
      assert.match(output, /The publisher was not checked/)
      assert.match(output, /NOT verified/)
    })

    it("fails when the fingerprint is someone else's", async() => {
      const {code, output} = await run([
        "verify", signed, "--fingerprint", await fingerprintOf(otherKey),
      ])

      assert.notEqual(code, 0, output)
      assert.match(output, /not the one named by --fingerprint/)
    })

    it("rejects something that is not a fingerprint", async() => {
      const {code, output} = await run(["verify", signed, "--fingerprint", "gesslar"])

      assert.notEqual(code, 0, output)
      assert.match(output, /is not an SSH key fingerprint/)
    })

    it("fails a package that is not signed", async() => {
      const dir = await makeProject("Unsigned")
      await run([dir])

      const {code, output} = await run([
        "verify", path.join(dir, "build", "Unsigned.mpackage"), "--fingerprint", fingerprint,
      ])

      assert.notEqual(code, 0, output)
      assert.match(output, /Unsigned\.mpackage is not signed\./)
    })

    it("catches a file edited after signing", async() => {
      const file = await tampered("edited", zip => {
        zip.updateFile("sounds/ding.txt", Buffer.from("dong\n"))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /Changed since signing: sounds\/ding\.txt/)
    })

    it("catches a file added after signing", async() => {
      const file = await tampered("added", zip => {
        zip.addFile("extra.lua", Buffer.from("os.exit()\n"))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /Not listed in the manifest: extra\.lua/)
    })

    it("catches a file removed after signing", async() => {
      const file = await tampered("removed", zip => {
        zip.deleteFile("sounds/ding.txt")
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /Listed in the manifest but missing: sounds\/ding\.txt/)
    })

    it("catches a file added to META-INF/", async() => {
      const file = await tampered("stray", zip => {
        zip.addFile("META-INF/extra.lua", Buffer.from("os.exit()\n"))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /Not listed in the manifest: META-INF\/extra\.lua/)
    })

    it("catches a manifest edited to match an edited file", async() => {
      const file = await tampered("manifest-edited", zip => {
        const changed = Buffer.from("dong\n")
        const manifest = JSON.parse(zip.readFile(MANIFEST).toString("utf8"))

        manifest.files["sounds/ding.txt"] = sha256(changed)
        zip.updateFile("sounds/ding.txt", changed)
        zip.updateFile(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + "\n"))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /The signature does not match the manifest/)
    })

    it("catches a package re-signed with someone else's key", async() => {
      // Everything is consistent here: the files match the manifest, and the
      // signature matches the manifest. Only the fingerprint tells it apart.
      const file = await tampered("re-signed", async zip => {
        const changed = Buffer.from("dong\n")
        const manifest = JSON.parse(zip.readFile(MANIFEST).toString("utf8"))

        manifest.files["sounds/ding.txt"] = sha256(changed)

        const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n")

        zip.updateFile("sounds/ding.txt", changed)
        zip.updateFile(MANIFEST, bytes)
        zip.updateFile(SIGNATURE, await signWith(bytes, otherKey))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /The signature matches the manifest/)
      assert.match(output, /not the one named by --fingerprint/)
      assert.match(output, /NOT verified/)
    })

    it("refuses a signature made for another purpose", async() => {
      const file = await tampered("other-purpose", async zip => {
        zip.updateFile(SIGNATURE, await signWith(zip.readFile(MANIFEST), key, "git"))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /made for 'git', not for a package/)
    })

    it("refuses a manifest version it does not know", async() => {
      const file = await tampered("newer", async zip => {
        const manifest = JSON.parse(zip.readFile(MANIFEST).toString("utf8"))

        manifest.version = 2

        const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n")

        zip.updateFile(MANIFEST, bytes)
        zip.updateFile(SIGNATURE, await signWith(bytes, key))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /A newer muddy may be able to check it/)
    })

    it("reports the address a package names for its key, as unchecked", async() => {
      const dir = await makeProject("Claimed")
      const url = "https://example.org/keys.pub"
      const built = await run([dir, "--sign", key, "--public-key-url", url])

      assert.equal(built.code, 0, built.output)

      const file = path.join(dir, "build", "Claimed.mpackage")
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.equal(code, 0, output)
      assert.match(output, /says its signing key is published at https:\/\/example\.org\/keys\.pub/)
      assert.match(output, /muddy has not checked that address/)
    })

    it("does not pass a package on the strength of the address it names", async() => {
      const dir = await makeProject("Forged")
      const built = await run([
        dir, "--sign", otherKey, "--public-key-url", "https://example.org/keys.pub",
      ])

      assert.equal(built.code, 0, built.output)

      const file = path.join(dir, "build", "Forged.mpackage")
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /The signing key is not the one named by --fingerprint/)
    })

    it("catches an address changed after signing", async() => {
      const file = await tampered("readdressed", zip => {
        const manifest = JSON.parse(zip.readFile(MANIFEST).toString("utf8"))

        manifest.publicKeyUrl = "https://forger.example/keys.pub"
        zip.updateFile(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + "\n"))
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /The signature does not match the manifest/)
      assert.doesNotMatch(output, /forger\.example/)
    })

    it("refuses a manifest whose address is not an https:// address", async() => {
      for(const value of ["file:///etc/passwd", "https://example.org/\u001b[31mred", 7]) {
        const file = await tampered("misaddressed", async zip => {
          const manifest = JSON.parse(zip.readFile(MANIFEST).toString("utf8"))

          manifest.publicKeyUrl = value

          const bytes = Buffer.from(JSON.stringify(manifest, null, 2) + "\n")

          zip.updateFile(MANIFEST, bytes)
          zip.updateFile(SIGNATURE, await signWith(bytes, key))
        })
        const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

        assert.notEqual(code, 0, output)
        assert.match(output, /publicKeyUrl is not an https:\/\/ address/)
        assert.doesNotMatch(output, /says its signing key is published at/)
      }
    })

    describe("with --public-key-url", () => {
      const url = "https://example.org/keys.pub"
      let publisherKey
      let otherPublicKey

      before(async() => {
        publisherKey = (await readFile(`${key}.pub`, "utf8")).trim()
        otherPublicKey = (await readFile(`${otherKey}.pub`, "utf8")).trim()
      })

      it("appears in verify --help output", async() => {
        const {output} = await run(["verify", "--help"])
        assert.match(output, /--public-key-url <url>/)
      })

      it("passes a package whose signing key is listed at the address", async() => {
        const {code, output} = await run(
          ["verify", signed, "--public-key-url", url],
          {[url]: {body: `${otherPublicKey}\n${publisherKey}\n`}}
        )

        assert.equal(code, 0, output)
        assert.match(output, /The signing key is listed at https:\/\/example\.org\/keys\.pub/)
        assert.match(output, /Signed\.mpackage is verified/)
      })

      it("reads keys that carry comments, options or a signer's name", async() => {
        const [type, blob] = publisherKey.split(" ")
        const lists = [
          `# release keys\n\n${type} ${blob} me@example\n`,
          `no-agent-forwarding ${type} ${blob}\r\n`,
          `me@example namespaces="mpackage" ${type} ${blob}\n`,
        ]

        for(const body of lists) {
          const {code, output} = await run(
            ["verify", signed, "--public-key-url", url], {[url]: {body}}
          )

          assert.equal(code, 0, `${body}\n${output}`)
        }
      })

      it("fails when the signing key is not listed there, and says how many are", async() => {
        const {code, output} = await run(
          ["verify", signed, "--public-key-url", url],
          {[url]: {body: `${otherPublicKey}\n`}}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /The signing key is not among the 1 key listed at/)
        assert.match(output, /is NOT verified/)
      })

      it("fails when the address cannot be reached", async() => {
        const {code, output} = await run(["verify", signed, "--public-key-url", url], {})

        assert.notEqual(code, 0, output)
        assert.match(output, /The keys at https:\/\/example\.org\/keys\.pub could not be read/)
      })

      it("fails when the server does not have the page", async() => {
        const {code, output} = await run(
          ["verify", signed, "--public-key-url", url],
          {[url]: {status: 404, body: publisherKey}}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /could not be read\. The server answered 404/)
      })

      it("fails when the page lists no keys", async() => {
        const {code, output} = await run(
          ["verify", signed, "--public-key-url", url],
          {[url]: {body: `<html>${fingerprint}</html>\n`}}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /could not be read\. It lists no public keys/)
      })

      /**
       * A page that sends whoever asks on to another address.
       *
       * @param {string} location - Where it sends them
       * @returns {{status: number, headers: {location: string}}} The page
       */
      const redirect = location => ({status: 302, headers: {location}})

      it("follows a redirect to another https:// address", async() => {
        const {code, output} = await run(["verify", signed, "--public-key-url", url], {
          [url]: redirect("https://cdn.example.org/keys.pub"),
          "https://cdn.example.org/keys.pub": {body: `${publisherKey}\n`},
        })

        assert.equal(code, 0, output)
      })

      it("follows a redirect given as a path", async() => {
        const {code, output} = await run(["verify", signed, "--public-key-url", url], {
          [url]: redirect("/moved/keys.pub"),
          "https://example.org/moved/keys.pub": {body: `${publisherKey}\n`},
        })

        assert.equal(code, 0, output)
      })

      it("fails when the address redirects to one that is not https://", async() => {
        const {code, output} = await run(["verify", signed, "--public-key-url", url], {
          [url]: redirect("http://example.org/keys.pub"),
          "http://example.org/keys.pub": {body: `${publisherKey}\n`},
        })

        assert.notEqual(code, 0, output)
        assert.match(output, /redirects to 'http:\/\/example\.org\/keys\.pub', which is not an https:\/\/ address/)
      })

      it("fails when a redirect leaves https:// and comes back", async() => {
        const {code, output} = await run(["verify", signed, "--public-key-url", url], {
          [url]: redirect("https://one.example.org/keys.pub"),
          "https://one.example.org/keys.pub": redirect("http://two.example.org/keys.pub"),
          "http://two.example.org/keys.pub": redirect("https://three.example.org/keys.pub"),
          "https://three.example.org/keys.pub": {body: `${publisherKey}\n`},
        })

        assert.notEqual(code, 0, output)
        assert.match(output, /redirects to 'http:\/\/two\.example\.org\/keys\.pub'/)
      })

      it("fails when the address redirects without end", async() => {
        const {code, output} = await run(["verify", signed, "--public-key-url", url], {
          [url]: redirect("https://example.org/again.pub"),
          "https://example.org/again.pub": redirect(url),
        })

        assert.notEqual(code, 0, output)
        assert.match(output, /could not be read\. It redirects more than 5 times/)
      })

      it("stops reading a page that is far larger than a list of keys", async() => {
        // The page never ends, so only stopping at the limit gives this answer.
        const {code, output} = await run(
          ["verify", signed, "--public-key-url", url], {[url]: {endless: true}}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /could not be read\. It is far larger than a list of keys/)
      })

      it("rejects an address that is not https://", async() => {
        const {code, output} = await run(
          ["verify", signed, "--public-key-url", "http://example.org/keys.pub"], {}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /is not an https:\/\/ address/)
      })

      it("needs both to hold when a fingerprint is given too", async() => {
        const listed = {[url]: {body: `${publisherKey}\n`}}
        const both = await run(
          ["verify", signed, "--fingerprint", fingerprint, "--public-key-url", url], listed
        )

        assert.equal(both.code, 0, both.output)

        const wrongList = await run(
          ["verify", signed, "--fingerprint", fingerprint, "--public-key-url", url],
          {[url]: {body: `${otherPublicKey}\n`}}
        )

        assert.notEqual(wrongList.code, 0, wrongList.output)

        const wrongFingerprint = await run([
          "verify", signed, "--fingerprint", await fingerprintOf(otherKey),
          "--public-key-url", url,
        ], listed)

        assert.notEqual(wrongFingerprint.code, 0, wrongFingerprint.output)
      })

      it("does not fetch the address a package names for itself", async() => {
        const dir = await makeProject("SelfNamed")
        const built = await run([dir, "--sign", key, "--public-key-url", url])

        assert.equal(built.code, 0, built.output)

        const file = path.join(dir, "build", "SelfNamed.mpackage")
        const {code, output} = await run(
          ["verify", file], {[url]: {body: `${publisherKey}\n`}}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /says its signing key is published at https:\/\/example\.org\/keys\.pub/)
        assert.match(output, /The publisher was not checked/)
      })

      it("still catches a file edited after signing when the key is listed", async() => {
        const file = await tampered("edited-listed", zip => {
          zip.updateFile("config.lua", Buffer.from("-- changed\n"))
        })
        const {code, output} = await run(
          ["verify", file, "--public-key-url", url],
          {[url]: {body: `${publisherKey}\n`}}
        )

        assert.notEqual(code, 0, output)
        assert.match(output, /Changed since signing: config\.lua/)
      })
    })

    it("fails a package whose signature file is missing", async() => {
      const file = await tampered("half", zip => {
        zip.deleteFile(SIGNATURE)
      })
      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
      assert.match(output, /The signature is incomplete/)
    })

    it("fails on a file that is not a package", async() => {
      const file = path.join(tmpDir, "not-a-package.mpackage")
      await writeFile(file, "this is not a zip archive")

      const {code, output} = await run(["verify", file, "--fingerprint", fingerprint])

      assert.notEqual(code, 0, output)
    })

    it("fails when the package does not exist", async() => {
      const {code, output} = await run(["verify", path.join(tmpDir, "nope.mpackage")])

      assert.notEqual(code, 0, output)
      assert.match(output, /No such mpackage/)
    })
  })

  describe("muddy signer", () => {
    const url = "https://keys.example.org/release.pub"
    let named
    let publisherKey
    let otherPublicKey

    /**
     * Runs `muddy signer --json` and parses what it prints.
     *
     * @param {string} file - The package to report on
     * @param {object} pages - What the web answers, by address
     * @returns {Promise<{code: number, report: object}>}
     */
    async function report(file, pages) {
      const {code, output} = await run(["signer", file, "--json"], pages)

      return {code, report: JSON.parse(output)}
    }

    before(async() => {
      publisherKey = (await readFile(`${key}.pub`, "utf8")).trim()
      otherPublicKey = (await readFile(`${otherKey}.pub`, "utf8")).trim()

      const dir = await makeProject("Addressed")
      const built = await run([dir, "--sign", key, "--public-key-url", url])

      assert.equal(built.code, 0, built.output)
      named = path.join(dir, "build", "Addressed.mpackage")
    })

    it("appears in --help output", async() => {
      const {output} = await run(["--help"])
      assert.match(output, /signer \[options\] <mpackage>/)
    })

    it("confirms a package whose key is published where it says", async() => {
      const {code, output} = await run(
        ["signer", named], {[url]: {body: `${publisherKey}\n`}}
      )

      assert.equal(code, 0, output)
      assert.ok(output.includes(`Signed by the key ${fingerprint}`), output)
      assert.match(output, /says that key is published at https:\/\/keys\.example\.org\/release\.pub/)
      assert.match(output, /That address lists the key/)
      assert.match(output, /was signed by whoever publishes at keys\.example\.org/)
      assert.match(output, /yours to judge/)
    })

    it("never says a package is verified", async() => {
      const {output} = await run(
        ["signer", named], {[url]: {body: `${publisherKey}\n`}}
      )

      assert.doesNotMatch(output, /verified/i)
    })

    it("fails when the address does not list the key, and shows the keys it does list", async() => {
      const {code, output} = await run(
        ["signer", named], {[url]: {body: `${otherPublicKey}\n`}}
      )

      assert.notEqual(code, 0, output)
      assert.match(output, /That address does not list the key/)
      assert.ok(output.includes(await fingerprintOf(otherKey)), output)
      assert.doesNotMatch(output, /was signed by whoever publishes at/)
    })

    it("fails when the address cannot be read", async() => {
      const {code, output} = await run(["signer", named], {})

      assert.notEqual(code, 0, output)
      assert.match(output, /That address could not be read/)
    })

    it("reports a signed package that names no address, without failing it", async() => {
      const {code, output} = await run(["signer", signed], {})

      assert.equal(code, 0, output)
      assert.ok(output.includes(`Signed by the key ${fingerprint}`), output)
      assert.match(output, /names no address for its signing key/)
    })

    it("fails a package changed after signing, before asking the address anything", async() => {
      const file = path.join(tmpDir, "addressed-edited.mpackage")
      const zip = new AdmZip(named)

      zip.updateFile("config.lua", Buffer.from("-- changed\n"))
      zip.writeZip(file)

      const {code, output} = await run(
        ["signer", file], {[url]: {body: `${publisherKey}\n`}}
      )

      assert.notEqual(code, 0, output)
      assert.match(output, /Changed since signing: config\.lua/)
      assert.doesNotMatch(output, /was signed by whoever publishes at/)
    })

    it("does not follow an address edited into the manifest after signing", async() => {
      const forged = "https://forger.example/keys.pub"
      const file = path.join(tmpDir, "addressed-forged.mpackage")
      const zip = new AdmZip(named)
      const manifest = JSON.parse(zip.readFile(MANIFEST).toString("utf8"))

      manifest.publicKeyUrl = forged
      zip.updateFile(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + "\n"))
      zip.writeZip(file)

      const {code, output} = await run(
        ["signer", file], {[forged]: {body: `${publisherKey}\n`}}
      )

      assert.notEqual(code, 0, output)
      assert.match(output, /The signature does not match the manifest/)
      assert.doesNotMatch(output, /forger\.example/)
    })

    it("fails a package that is not signed", async() => {
      const dir = await makeProject("Bare")
      const built = await run([dir])

      assert.equal(built.code, 0, built.output)

      const {code, output} = await run(
        ["signer", path.join(dir, "build", "Bare.mpackage")], {}
      )

      assert.notEqual(code, 0, output)
      assert.match(output, /Bare\.mpackage is not signed/)
    })

    it("prints the same findings as JSON, and nothing else, with --json", async() => {
      const {code, report: found} = await report(
        named, {[url]: {body: `${otherPublicKey}\n${publisherKey}\n`}}
      )

      assert.equal(code, 0)
      assert.deepEqual(found, {
        file: "Addressed.mpackage",
        signed: true,
        intact: true,
        fingerprint,
        keyType: "ssh-ed25519",
        publicKeyUrl: url,
        publicKeyHost: "keys.example.org",
        listed: true,
        listedFingerprints: [await fingerprintOf(otherKey), fingerprint],
        errorMessage: null,
      })
    })

    it("says in JSON when the key is not listed, and exits non-zero", async() => {
      const {code, report: found} = await report(
        named, {[url]: {body: `${otherPublicKey}\n`}}
      )

      assert.notEqual(code, 0)
      assert.equal(found.listed, false)
      assert.deepEqual(found.listedFingerprints, [await fingerprintOf(otherKey)])
      assert.equal(found.errorMessage, "The address the package names does not list its signing key.")
    })

    it("says in JSON that it could not find out, when the address cannot be read", async() => {
      const {code, report: found} = await report(named, {[url]: {status: 404}})

      assert.notEqual(code, 0)
      assert.equal(found.listed, null)
      assert.equal(
        found.errorMessage,
        "The address the package names could not be read. The server answered 404."
      )
    })

    it("gives a reason in JSON whenever it exits non-zero", async() => {
      const edited = path.join(tmpDir, "addressed-edited-json.mpackage")
      const zip = new AdmZip(named)

      zip.updateFile("config.lua", Buffer.from("-- changed\n"))
      zip.writeZip(edited)

      const changed = await report(edited, {[url]: {body: `${publisherKey}\n`}})

      assert.notEqual(changed.code, 0)
      assert.equal(changed.report.intact, false)
      assert.equal(changed.report.errorMessage, "1 file does not match the manifest.")

      const dir = await makeProject("BareJson")
      const built = await run([dir])

      assert.equal(built.code, 0, built.output)

      const unsigned = await report(path.join(dir, "build", "BareJson.mpackage"), {})

      assert.notEqual(unsigned.code, 0)
      assert.equal(unsigned.report.signed, false)
      assert.equal(unsigned.report.errorMessage, "The package is not signed.")
    })

    it("answers in JSON when the package cannot be read at all", async() => {
      const missing = await report(path.join(tmpDir, "no-such.mpackage"), {})

      assert.notEqual(missing.code, 0)
      assert.equal(missing.report.signed, null)
      assert.equal(missing.report.intact, null)
      assert.match(missing.report.errorMessage, /^No such mpackage /)

      const notOne = path.join(tmpDir, "not-a-package.mpackage")

      await writeFile(notOne, "this is not a zip file\n")

      const unreadable = await report(notOne, {})

      assert.notEqual(unreadable.code, 0)
      assert.equal(unreadable.report.signed, null)
      assert.match(unreadable.report.errorMessage, /^Reading not-a-package\.mpackage as a package\./)
    })

    it("leaves listed empty in JSON when the package names no address", async() => {
      const {code, report: found} = await report(signed, {})

      assert.equal(code, 0)
      assert.equal(found.publicKeyUrl, null)
      assert.equal(found.listed, null)
      assert.equal(found.errorMessage, null)
      assert.equal(found.fingerprint, fingerprint)
    })
  })

  describe("muddy unpack", () => {
    it("leaves the signature out of the project, and says so", async() => {
      const target = path.join(tmpDir, "Unpacked")
      const {code, output} = await run(["unpack", signed, target])

      assert.equal(code, 0, output)
      assert.match(output, /Leaving out the package's signature/)
      assert.equal(await exists(path.join(target, "src", "resources", "META-INF")), false)
      assert.equal(await exists(path.join(target, "src", "resources", "sounds", "ding.txt")), true)
    })

    it("rebuilds an unpacked signed package without a stale signature", async() => {
      const target = path.join(tmpDir, "Rebuilt")

      await run(["unpack", signed, target])

      const {code, output} = await run([target])
      assert.equal(code, 0, output)

      const names = [...contentsOf(path.join(target, "build", "Signed.mpackage")).keys()]
      assert.ok(names.every(name => !name.startsWith("META-INF/")), names.join(", "))
    })
  })
})
