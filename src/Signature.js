import {DirectoryObject, Sass} from "@gesslar/toolkit"
import AdmZip from "adm-zip"
import {spawn} from "node:child_process"
import {createHash} from "node:crypto"
import {mkdtempSync} from "node:fs"
import os from "node:os"
import path from "node:path"
import process from "node:process"

import Disk from "./Disk.js"

/**
 * Type imports.
 *
 * @import {FileObject} from "@gesslar/toolkit"
 */

/**
 * What `Signature.verify` found in a package.
 *
 * @typedef {object} Verdict
 * @property {boolean} ok - True only when every check passed
 * @property {boolean} signed - Whether the package carries a signature at all
 * @property {Array<string>} incomplete - Signature files the package lacks
 * @property {"good"|"bad"|"unusable"|null} signature - Result of checking the signature against the manifest
 * @property {string|null} signatureDetail - Why the signature is bad or unusable
 * @property {{fingerprint: string, type: string}|null} signer - The key that signed, when the signature is good
 * @property {"matched"|"mismatched"|"unchecked"} publisher - How the signer compares with the fingerprint asked for
 * @property {"listed"|"unlisted"|"unreadable"|"unchecked"} listing - Whether the signer is among the keys published at the address asked for
 * @property {string|null} listingDetail - Why the published keys could not be read
 * @property {number} listedKeys - How many keys the address lists
 * @property {Array<string>} listedFingerprints - The fingerprint of each key the address lists
 * @property {string|null} manifestProblem - Why the manifest could not be used
 * @property {string|null} publicKeyUrl - Where the package says its signing key is published. A claim by whoever signed, which nothing here has checked
 * @property {number} listed - How many files the manifest lists
 * @property {Array<string>} changed - Listed files whose content differs
 * @property {Array<string>} missing - Listed files the package lacks
 * @property {Array<string>} unlisted - Files the manifest does not list
 * @property {Array<string>} duplicated - Paths the archive holds more than once
 */

/**
 * Signs a package's contents with an SSH key, and checks a signed package.
 *
 * A signature cannot cover the file it sits in, so it covers a manifest: a list
 * of every other file in the package with its SHA-256. The package then carries
 * two files in `META-INF/`: the manifest, and the signature over the manifest.
 *
 * An SSH signature holds the public key that made it. That key proves nothing
 * by itself, since anyone can sign a package with a key of their own. What ties
 * a package to a publisher is the fingerprint the person checking it supplies.
 *
 * A manifest may also name the address where the signer publishes their public
 * key. Being in the manifest, it is covered by the signature, so it is the
 * signer's own claim. It tells someone checking the package where to look, and
 * the address is what they judge.
 *
 * So there are two ways to say whose key to expect: its fingerprint, or the
 * address its owner publishes it at. Both come from the person checking.
 *
 * With neither, the most that can be said is that the package's own claim
 * holds: its signing key really is published at the address it names. That
 * ties the package to whoever controls the address, and leaves the reader to
 * judge whether that is the publisher they wanted.
 *
 * The signing and the checking are done by `ssh-keygen`, which ships with
 * Windows, macOS and Linux.
 */
export default class Signature {
  static DIRECTORY = "META-INF"
  static MANIFEST = "manifest.json"
  static SIGNATURE = "signature.sig"
  static VERSION = 1
  static ALGORITHM = "sha256"

  /**
   * What the signature says it is for. ssh-keygen refuses a signature made
   * for any other purpose, so one made for a git commit cannot be passed off
   * as a package signature.
   */
  static NAMESPACE = "mpackage"

  /**
   * How long to wait for ssh-keygen when it has nothing to ask anyone.
   *
   * Windows' own ssh-keygen, run in an SSH session that has no terminal, does
   * not exit after an error and does not read piped input. (At a terminal, and
   * on GitHub's Windows runners, it does both.) A limit turns that into a
   * failure with a reason.
   */
  static PATIENCE = 20_000

  /**
   * The most a list of published keys may hold, in bytes. A real one is a few
   * hundred per key.
   */
  static LISTING_LIMIT = 1024 * 1024

  /** How many redirects are followed on the way to a list of published keys. */
  static REDIRECT_LIMIT = 5

  /** The answers that send a request on to another address. */
  static #REDIRECTS = new Set([301, 302, 303, 307, 308])

  /**
   * Reads an SSH key fingerprint as typed, with or without its `SHA256:`
   * prefix.
   *
   * @param {string} input - The fingerprint as given on the command line
   * @returns {string} The fingerprint with its `SHA256:` prefix
   * @throws {Sass} If the input is not a SHA-256 key fingerprint
   */
  static fingerprint(input) {
    const cleaned = String(input ?? "").trim().replace(/^SHA256:/i, "")

    if(!/^[A-Za-z0-9+/]{43}$/.test(cleaned))
      throw Sass.new(
        `'${input}' is not an SSH key fingerprint. A fingerprint is `+
        `'SHA256:' followed by 43 characters, which `+
        `'ssh-keygen -lf <key file>' shows.`
      )

    return `SHA256:${cleaned}`
  }

  /**
   * Whether a value is an address a public key can be published at.
   *
   * @param {unknown} value - The value to test
   * @returns {boolean} True for an https:// address with no spaces or control characters
   */
  static #isPublicKeyUrl(value) {
    return typeof value === "string"
      && /^https:\/\/[^\s\p{Cc}]+$/u.test(value)
      && URL.canParse(value)
  }

  /**
   * Reads the address of a published public key as typed.
   *
   * @param {string} input - The address as given on the command line
   * @returns {string} The address
   * @throws {Sass} If the input is not an https:// address
   */
  static publicKeyUrl(input) {
    const cleaned = String(input ?? "").trim()

    if(!Signature.#isPublicKeyUrl(cleaned))
      throw Sass.new(
        `'${input}' is not an https:// address. --public-key-url takes the `+
        `address where a public key is published, such as `+
        `'https://example.org/keys.pub'.`
      )

    return cleaned
  }

  /**
   * Confirms that ssh-keygen is installed and can read the key, so a build
   * that cannot sign stops before it does any work.
   *
   * @param {FileObject} keyFile - The signing key's file
   * @returns {Promise<string>} The key's fingerprint
   * @throws {Sass} If ssh-keygen is missing or the file is not a key
   */
  static async assertCanSign(keyFile) {
    if(!await keyFile.exists)
      throw Sass.new(
        `No such key file '${keyFile.path}', so the package cannot be signed.`
      )

    const {stdout, stderr} = await Signature.#run("ssh-keygen", [
      "-l", "-E", "sha256", "-f", keyFile.path,
    ], {timeout: Signature.PATIENCE})
    const fingerprint = /^\d+ (SHA256:\S+)/m.exec(stdout)?.[1]

    if(!fingerprint)
      throw Sass.new(
        `'${keyFile.path}' is not an SSH key that ssh-keygen can read, so `+
        `the package cannot be signed.\n${(stderr || stdout).trim()}`
      )

    return fingerprint
  }

  /**
   * Writes the manifest and its signature into the work directory's
   * `META-INF/`, covering every file already there.
   *
   * @param {DirectoryObject} workDirectory - The staged package contents
   * @param {FileObject} keyFile - The signing key's file
   * @param {string} packageName - The package's name, recorded in the manifest
   * @param {string|null} [publicKeyUrl] - Where the signing key is published, recorded in the manifest when given
   * @returns {Promise<number>} How many files the manifest covers
   * @throws {Sass} If the package already has a `META-INF/`, or signing fails
   */
  static async sign(workDirectory, keyFile, packageName, publicKeyUrl=null) {
    const metaDirectory = workDirectory.getDirectory(Signature.DIRECTORY)

    if(await metaDirectory.exists)
      throw Sass.new(
        `The package already contains a ${Signature.DIRECTORY}/ folder, `+
        `which is where its signature goes. Consider removing `+
        `src/resources/${Signature.DIRECTORY}.`
      )

    const files = await Signature.#hashDirectory(workDirectory)

    await metaDirectory.assureExists()

    // The signature covers these exact bytes, so the file is written once and
    // never rewritten.
    const manifestFile = metaDirectory.getFile(Signature.MANIFEST)
    await manifestFile.write(JSON.stringify({
      version: Signature.VERSION,
      package: packageName,
      ...publicKeyUrl ? {publicKeyUrl} : {},
      algorithm: Signature.ALGORITHM,
      files,
    }, null, 2) + "\n")

    // ssh-keygen names its output after the file it signs.
    const written = metaDirectory.getFile(`${Signature.MANIFEST}.sig`)
    // With a terminal, someone may be typing a passphrase, so there is no
    // limit. Without one there is nobody to wait for.
    const {code, stderr, timedOut} = await Signature.#run("ssh-keygen", [
      "-Y", "sign", "-f", keyFile.path, "-n", Signature.NAMESPACE,
      manifestFile.path,
    ], {timeout: process.stdin.isTTY ? 0 : Signature.PATIENCE})

    if(code !== 0 || !await written.exists)
      throw Sass.new([
        `ssh-keygen could not sign the package.`,
        timedOut && `It did not finish within ${Signature.PATIENCE / 1000} seconds.`,
        stderr.trim(),
      ].filter(Boolean).join("\n"))

    await written.move(metaDirectory.getFile(Signature.SIGNATURE).path)

    return Object.keys(files).length
  }

  /**
   * Checks a package's signature, its contents against the manifest, and the
   * signer against a fingerprint.
   *
   * @param {FileObject} mpackageFile - The package to check
   * @param {string|null} fingerprint - The publisher's fingerprint, if one was given
   * @param {string|null} [publicKeyUrl] - The address the publisher's keys are listed at, if one was given
   * @param {object} [options] - Options
   * @param {boolean} [options.named] - Look for the signing key at the address the package itself names, when no address was given. This tests the package's claim, and says nothing of whether the address is the right publisher's
   * @returns {Promise<Verdict>} What was found
   * @throws {Sass} If the file is not a readable archive, or ssh-keygen is missing
   */
  static async verify(
    mpackageFile, fingerprint, publicKeyUrl=null, options={}
  ) {
    /** @type {Verdict} */
    const verdict = {
      ok: false,
      signed: false,
      incomplete: [],
      signature: null,
      signatureDetail: null,
      signer: null,
      publisher: "unchecked",
      listing: "unchecked",
      listingDetail: null,
      listedKeys: 0,
      listedFingerprints: [],
      manifestProblem: null,
      publicKeyUrl: null,
      listed: 0,
      changed: [],
      missing: [],
      unlisted: [],
      duplicated: [],
    }

    const {contents, duplicated} = Signature.#readArchive(mpackageFile)
    const prefix = `${Signature.DIRECTORY}/`
    const inMeta = name => name.startsWith(prefix)

    verdict.duplicated = duplicated
    verdict.signed = [...contents.keys()].some(inMeta)

    if(!verdict.signed)
      return verdict

    const manifestData = contents.get(prefix + Signature.MANIFEST)
    const signatureData = contents.get(prefix + Signature.SIGNATURE)

    verdict.incomplete = [
      [Signature.MANIFEST, manifestData],
      [Signature.SIGNATURE, signatureData],
    ].filter(([, data]) => !data).map(([name]) => prefix + name)

    if(verdict.incomplete.length > 0)
      return verdict

    Object.assign(
      verdict, await Signature.#checkSignature(manifestData, signatureData)
    )

    if(verdict.signer && fingerprint)
      verdict.publisher = verdict.signer.fingerprint === fingerprint
        ? "matched"
        : "mismatched"

    const known = new Set(
      [Signature.MANIFEST, Signature.SIGNATURE].map(name => prefix + name)
    )

    // Nothing vouches for a file in META-INF/ besides the two above, so any
    // other file there counts as unlisted.
    const strays = [...contents.keys()].filter(n => inMeta(n) && !known.has(n))
    const listed = Signature.#readManifest(manifestData, verdict)

    if(listed) {
      verdict.listed = Object.keys(listed).length

      for(const [name, expected] of Object.entries(listed)) {
        const data = inMeta(name) ? undefined : contents.get(name)

        if(!data)
          verdict.missing.push(name)
        else if(Signature.#hash(data) !== String(expected).toLowerCase())
          verdict.changed.push(name)
      }

      verdict.unlisted = [...contents.keys()]
        .filter(name => !inMeta(name) && !Object.hasOwn(listed, name))
        .concat(strays)
        .sort()
    }

    // The address a package names is only its signer's word once the signature
    // is good, and it is only read from a manifest that could be used.
    const address = publicKeyUrl
      ?? (options?.named ? verdict.publicKeyUrl : null)

    if(verdict.signer && address) {
      const {fingerprints, problem} = await Signature.#publishedKeys(address)

      if(fingerprints === null) {
        verdict.listing = "unreadable"
        verdict.listingDetail = problem
      } else {
        verdict.listedKeys = fingerprints.size
        verdict.listedFingerprints = [...fingerprints]
        verdict.listing = fingerprints.has(verdict.signer.fingerprint)
          ? "listed"
          : "unlisted"
      }
    }

    // The publisher has to be named one way or the other, and no way that was
    // asked for may fail.
    const named = verdict.publisher === "matched"
      || (verdict.listing === "listed" && publicKeyUrl !== null)
    const refuted = verdict.publisher === "mismatched"
      || verdict.listing === "unlisted"
      || verdict.listing === "unreadable"

    verdict.ok = verdict.signature === "good"
      && named
      && !refuted
      && verdict.manifestProblem === null
      && [
        verdict.changed, verdict.missing, verdict.unlisted, verdict.duplicated,
      ].every(list => list.length === 0)

    return verdict
  }

  /**
   * Parses the manifest, recording in the verdict why it cannot be used when
   * that is the case.
   *
   * @param {Buffer} data - The manifest's bytes
   * @param {Verdict} verdict - The verdict to record a problem in
   * @returns {Record<string, string>|null} The listed files, or null
   */
  static #readManifest(data, verdict) {
    let manifest

    try {
      manifest = JSON.parse(data.toString("utf8"))
    } catch(error) {
      verdict.manifestProblem = `The manifest is not valid JSON: ${error.message}`

      return null
    }

    const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v)

    if(!isObject(manifest) || manifest.version !== Signature.VERSION) {
      verdict.manifestProblem =
        `The manifest is version ${manifest?.version}, and this muddy reads `+
        `version ${Signature.VERSION}. A newer muddy may be able to check it.`

      return null
    }

    const {algorithm, files, publicKeyUrl} = manifest

    if(algorithm !== Signature.ALGORITHM || !isObject(files)) {
      verdict.manifestProblem =
        `The manifest does not list its files with `+
        `${Signature.ALGORITHM} hashes.`

      return null
    }

    if(publicKeyUrl !== undefined) {
      if(!Signature.#isPublicKeyUrl(publicKeyUrl)) {
        verdict.manifestProblem =
          `The manifest's publicKeyUrl is not an https:// address.`

        return null
      }

      verdict.publicKeyUrl = publicKeyUrl
    }

    return manifest.files
  }

  /**
   * Checks the signature over the manifest with ssh-keygen.
   *
   * The key that made the signature is read out of it, and ssh-keygen is told
   * to accept that key alone. So a pass here means "this key signed this
   * manifest", and says nothing yet about whose key it is.
   *
   * @param {Buffer} manifestData - The manifest's bytes
   * @param {Buffer} signatureData - The armored SSH signature
   * @returns {Promise<Pick<Verdict, "signature"|"signatureDetail"|"signer">>} The signature's part of the verdict
   */
  static async #checkSignature(manifestData, signatureData) {
    const parsed = Signature.#readSignature(signatureData.toString("latin1"))

    if(!parsed)
      return {
        signature: "unusable",
        signatureDetail: `${Signature.SIGNATURE} is not an SSH signature.`,
        signer: null,
      }

    if(parsed.namespace !== Signature.NAMESPACE)
      return {
        signature: "unusable",
        signatureDetail:
          `It was made for '${parsed.namespace}', not for a package.`,
        signer: null,
      }

    const temp = new DirectoryObject(
      mkdtempSync(path.join(os.tmpdir(), "muddy-verify-"))
    )

    try {
      const signatureFile = temp.getFile(Signature.SIGNATURE)
      const allowedFile = temp.getFile("allowed_signers")

      await signatureFile.writeBinary(signatureData)
      await allowedFile.write(
        `signer ${parsed.type} ${parsed.publicKey.toString("base64")}\n`
      )

      const {code, stderr, timedOut} = await Signature.#run("ssh-keygen", [
        "-Y", "verify", "-f", allowedFile.path, "-I", "signer",
        "-n", Signature.NAMESPACE, "-s", signatureFile.path,
      ], {input: manifestData, timeout: Signature.PATIENCE})

      if(timedOut)
        return {
          signature: "unusable",
          signatureDetail:
            `ssh-keygen did not answer within `+
            `${Signature.PATIENCE / 1000} seconds. Windows' own ssh-keygen `+
            `does this in an SSH session that has no terminal.`,
          signer: null,
        }

      if(code !== 0)
        return {signature: "bad", signatureDetail: stderr.trim(), signer: null}

      return {
        signature: "good",
        signatureDetail: null,
        signer: {fingerprint: parsed.fingerprint, type: parsed.type},
      }
    } finally {
      await Disk.deleteRecursive(temp, true)
    }
  }

  /**
   * Reads the public key and namespace out of an armored SSH signature.
   *
   * The layout is OpenSSH's PROTOCOL.sshsig: the magic `SSHSIG`, a version,
   * then length-prefixed strings for the public key, namespace, a reserved
   * field, the hash algorithm and the signature.
   *
   * @param {string} text - The armored signature
   * @returns {{publicKey: Buffer, type: string, namespace: string, fingerprint: string}|null} What the signature says of itself, or null if it is not one
   */
  static #readSignature(text) {
    const lines = text.split(/\r?\n/).map(line => line.trim())
    const begin = lines.indexOf("-----BEGIN SSH SIGNATURE-----")
    const end = lines.indexOf("-----END SSH SIGNATURE-----")

    if(begin === -1 || end <= begin)
      return null

    const blob = Buffer.from(lines.slice(begin + 1, end).join(""), "base64")
    let offset = 0

    const readString = from => {
      if(offset + 4 > from.length)
        throw new RangeError("Truncated.")

      const length = from.readUInt32BE(offset)
      const start = offset + 4

      if(start + length > from.length)
        throw new RangeError("Truncated.")

      offset = start + length

      return from.subarray(start, offset)
    }

    try {
      if(blob.subarray(0, 6).toString("latin1") !== "SSHSIG"
        || blob.readUInt32BE(6) !== 1)
        return null

      offset = 10

      const publicKey = readString(blob)
      const namespace = readString(blob).toString("utf8")

      // The key's own first field is its type, such as ssh-ed25519.
      offset = 0

      const type = readString(publicKey).toString("latin1")

      if(!/^[\w@.-]+$/.test(type))
        return null

      return {
        publicKey,
        type,
        namespace,
        fingerprint: Signature.#fingerprintOf(publicKey),
      }
    } catch {
      return null
    }
  }

  /**
   * Works out a public key's fingerprint, the way `ssh-keygen -l` shows it.
   *
   * @param {Buffer} publicKey - The key in its wire form
   * @returns {string} The fingerprint, with its `SHA256:` prefix
   */
  static #fingerprintOf(publicKey) {
    const digest = createHash("sha256").update(publicKey).digest("base64")

    return `SHA256:${digest.replace(/=+$/, "")}`
  }

  /**
   * Fetches the public keys published at an address.
   *
   * @param {string} url - An https:// address
   * @returns {Promise<{fingerprints: Set<string>|null, problem: string|null}>} The listed keys' fingerprints, or why they could not be read
   */
  static async #publishedKeys(url) {
    const unreadable = problem => ({fingerprints: null, problem})
    const signal = AbortSignal.timeout(Signature.PATIENCE)
    let address = url
    let text = null

    try {
      // Redirects are followed here, one at a time, so that every address is
      // seen before anything is asked of it. Left to fetch, a chain that
      // leaves https:// and comes back would look like any other.
      for(let hop = 0; text === null; hop++) {
        const response = await fetch(address, {redirect: "manual", signal})
        const location = response.headers.get("location")

        if(Signature.#REDIRECTS.has(response.status) && location) {
          await response.body?.cancel()

          if(hop === Signature.REDIRECT_LIMIT)
            return unreadable(`It redirects more than ${Signature.REDIRECT_LIMIT} times.`)

          const next = URL.parse(location, address)

          if(next?.protocol !== "https:")
            return unreadable(`It redirects to '${location}', which is not an https:// address.`)

          address = next.href

          continue
        }

        if(!response.ok) {
          await response.body?.cancel()

          return unreadable(`The server answered ${response.status}.`)
        }

        text = await Signature.#readUpTo(response, Signature.LISTING_LIMIT)

        if(text === null)
          return unreadable(`It is far larger than a list of keys.`)
      }
    } catch(error) {
      return unreadable(
        error.name === "TimeoutError"
          ? `It did not answer within ${Signature.PATIENCE / 1000} seconds.`
          : `${error.cause?.message ?? error.message}.`
      )
    }

    const fingerprints = Signature.#readKeyList(text)

    if(fingerprints.size === 0)
      return unreadable(`It lists no public keys.`)

    return {fingerprints, problem: null}
  }

  /**
   * Reads a response's text, giving up as soon as it runs past a limit, so
   * that a page of any size costs no more memory than the limit.
   *
   * @param {Response} response - The response to read
   * @param {number} limit - The most bytes to accept
   * @returns {Promise<string|null>} The text, or null if there was more than the limit
   */
  static async #readUpTo(response, limit) {
    if(!response.body)
      return ""

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ""
    let size = 0

    for(;;) {
      const {done, value} = await reader.read()

      if(done)
        return text + decoder.decode()

      size += value.byteLength

      if(size > limit) {
        await reader.cancel()

        return null
      }

      text += decoder.decode(value, {stream: true})
    }
  }

  /**
   * Reads the public keys out of a list of them, one to a line.
   *
   * A line is a key as `ssh-keygen` writes a `.pub` file: its type, the key in
   * base64, and perhaps a comment. Anything before the type is skipped, so the
   * lines of an `authorized_keys` or `allowed_signers` file are read too.
   *
   * @param {string} text - The list
   * @returns {Set<string>} The fingerprint of each key
   */
  static #readKeyList(text) {
    const fingerprints = new Set()

    for(const line of text.split(/\r?\n/)) {
      const words = line.trim().split(/\s+/)

      if(words[0] === "" || words[0].startsWith("#"))
        continue

      for(let index = 0; index < words.length - 1; index++) {
        if(!/^[\w@.-]+$/.test(words[index])
          || !/^[A-Za-z0-9+/]+=*$/.test(words[index + 1]))
          continue

        const key = Buffer.from(words[index + 1], "base64")

        // A key's own first field repeats its type, which is how a key is told
        // from any other word followed by base64.
        if(key.length < 4)
          continue

        const length = key.readUInt32BE(0)

        if(4 + length > key.length
          || key.subarray(4, 4 + length).toString("latin1") !== words[index])
          continue

        fingerprints.add(Signature.#fingerprintOf(key))

        break
      }
    }

    return fingerprints
  }

  /**
   * Reads every file in the archive, noting paths that occur more than once.
   * Tools disagree about which copy of a repeated path wins, so one that
   * repeats cannot be vouched for.
   *
   * @param {FileObject} mpackageFile - The package to read
   * @returns {{contents: Map<string, Buffer>, duplicated: Array<string>}} The files by path, and repeated paths
   * @throws {Sass} If the file is not a readable archive
   */
  static #readArchive(mpackageFile) {
    const contents = new Map()
    const duplicated = new Set()

    try {
      for(const entry of new AdmZip(mpackageFile.path).getEntries()) {
        if(entry.isDirectory)
          continue

        if(contents.has(entry.entryName))
          duplicated.add(entry.entryName)

        contents.set(entry.entryName, entry.getData())
      }
    } catch(error) {
      throw Sass.new(`Reading ${mpackageFile.name} as a package.`, error)
    }

    return {contents, duplicated: [...duplicated].sort()}
  }

  /**
   * Hashes every file under a directory.
   *
   * @param {DirectoryObject} directory - The directory to walk
   * @returns {Promise<Record<string, string>>} Hashes by path: relative, forward slashes, sorted
   */
  static async #hashDirectory(directory) {
    // A glob passes over dot-folders, and the package icon lives in one
    // (.mudlet/Icon), so the tree is walked instead.
    const walk = async dir => {
      const {files, directories} = await dir.read()

      return files.concat(...await Promise.all(directories.map(walk)))
    }

    const files = await walk(directory)
    const hashed = await Promise.all(files.map(async file => [
      file.relativeTo(directory).split(path.sep).join("/"),
      Signature.#hash(await file.readBinary()),
    ]))

    // Plain code-unit order, so every platform writes the same manifest.
    hashed.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)

    return Object.fromEntries(hashed)
  }

  /**
   * Hashes bytes the way the manifest records them.
   *
   * @param {Buffer} data - The bytes to hash
   * @returns {string} The SHA-256 as lower-case hexadecimal
   */
  static #hash(data) {
    return createHash(Signature.ALGORITHM).update(data).digest("hex")
  }

  /**
   * Runs ssh-keygen and collects what it printed.
   *
   * Without input, standard input is passed through, so a passphrase prompt
   * can reach the terminal.
   *
   * @param {string} program - The program to run
   * @param {Array<string>} args - The arguments
   * @param {object} [options] - Options
   * @param {Buffer} [options.input] - Bytes to feed to standard input
   * @param {number} [options.timeout] - Milliseconds to wait before stopping it; 0 waits for as long as it takes
   * @returns {Promise<{code: number, stdout: string, stderr: string, timedOut: boolean}>} The exit code and output
   * @throws {Sass} If the program is not installed
   */
  static #run(program, args, {input, timeout=0}={}) {
    return new Promise((resolve, reject) => {
      const child = spawn(program, args, {
        stdio: [input ? "pipe" : "inherit", "pipe", "pipe"],
      })
      let stdout = ""
      let stderr = ""
      let timedOut = false

      const timer = timeout > 0 && setTimeout(() => {
        timedOut = true
        child.kill()
      }, timeout)

      child.stdout.on("data", data => {
        stdout += data
      })
      child.stderr.on("data", data => {
        stderr += data
      })
      child.on("error", error => {
        clearTimeout(timer)
        reject(error.code === "ENOENT"
          ? Sass.new(
            `muddy signs and checks packages with OpenSSH's '${program}', `+
            `and could not find it on this machine.`
          )
          : Sass.new(`Running ${program}.`, error)
        )
      })
      child.on("close", code => {
        clearTimeout(timer)
        resolve({code: code ?? 1, stdout, stderr, timedOut})
      })

      if(input) {
        // The program may exit without reading everything it was sent.
        child.stdin.on("error", () => {})
        child.stdin.end(input)
      }
    })
  }
}
