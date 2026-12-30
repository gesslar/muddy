import c from "@gesslar/colours"
import {Sass, Valid} from "@gesslar/toolkit"
import process from "node:process"

import Signature from "./Signature.js"

/**
 * Type imports.
 *
 * @import {FileObject, Glog} from "@gesslar/toolkit"
 * @import {Verdict} from "./Signature.js"
 */

/**
 * The `muddy verify` and `muddy signer` commands: both check a signed package
 * and say what they found.
 *
 * `verify` answers "is this from the publisher I named", and passes or fails.
 * `signer` answers "who does this say it is from, and does that hold", and
 * leaves the judgement of the answer to the reader.
 */
export default class Verify {
  /**
   * Reports who signed a package, and whether the key is published at the
   * address the package names.
   *
   * @param {FileObject} mpackageFile - The package to report on
   * @param {Glog} glog - Logger instance for output
   * @param {object} [options] - Options
   * @param {boolean} [options.json] - Print the report as JSON, and nothing else
   * @returns {Promise<boolean>} True when the package is intact and everything it says of itself holds
   */
  async signer(mpackageFile, glog, options={}) {
    Valid.type(mpackageFile, "FileObject")
    Valid.type(glog, "Glog")

    if(options?.json)
      return await this.#signerJson(mpackageFile)

    const verdict = await Signature.verify(
      mpackageFile, null, null, {named: true}
    )
    const name = mpackageFile.name
    const {intact, holds, address, host} = this.#judge(verdict)

    if(!verdict.signed) {
      glog.error(c`{<B}${name}{B>} is not signed.`)

      return false
    }

    if(verdict.incomplete.length > 0) {
      glog.error(
        `The signature is incomplete. Missing: ${verdict.incomplete.join(", ")}`
      )

      return false
    }

    this.#reportSignature(verdict, glog)
    this.#reportContents(verdict, glog)

    if(!intact)
      return false

    if(address === null) {
      glog.warn(
        `The package names no address for its signing key, so nothing here `+
        `says whose key that is. Consider 'muddy verify' with the `+
        `fingerprint the publisher states.`
      )

      return true
    }

    glog.info(c`The package says that key is published at {other}${address}{/}`)

    if(verdict.listing === "listed") {
      glog.success(`That address lists the key.`)
      glog.info(
        c`{<B}${name}{B>} was signed by whoever publishes at {<B}${host}{B>}. `+
        `Whether that is the publisher you expect is yours to judge.`
      )
    } else if(verdict.listing === "unlisted") {
      glog.error(`That address does not list the key. It lists:`)

      for(const fingerprint of verdict.listedFingerprints)
        glog.error(c`  {<B}${fingerprint}{B>}`)
    } else {
      glog.error(`That address could not be read. ${verdict.listingDetail}`)
    }

    return holds
  }

  /**
   * Checks a package and reports the result.
   *
   * @param {FileObject} mpackageFile - The package to check
   * @param {Glog} glog - Logger instance for output
   * @param {object} [options] - Options
   * @param {string} [options.fingerprint] - The publisher's fingerprint, already normalised
   * @param {string} [options.publicKeyUrl] - The address the publisher's keys are listed at, already checked
   * @returns {Promise<boolean>} True only when the package is verified
   */
  async run(mpackageFile, glog, options={}) {
    Valid.type(mpackageFile, "FileObject")
    Valid.type(glog, "Glog")

    const fingerprint = options?.fingerprint ?? null
    const publicKeyUrl = options?.publicKeyUrl ?? null
    const verdict = await Signature.verify(
      mpackageFile, fingerprint, publicKeyUrl
    )
    const name = mpackageFile.name

    if(!verdict.signed) {
      glog.error(c`{<B}${name}{B>} is not signed.`)

      return false
    }

    if(verdict.incomplete.length > 0) {
      glog.error(
        `The signature is incomplete. Missing: ${verdict.incomplete.join(", ")}`
      )
      glog.error(c`{<B}${name}{B>} is NOT verified.`)

      return false
    }

    this.#reportSignature(verdict, glog)
    this.#reportContents(verdict, glog)
    this.#reportPublisher(verdict, fingerprint, publicKeyUrl, glog)

    if(verdict.ok)
      glog.success(c`{<B}${name}{B>} is verified.`)
    else
      glog.error(c`{<B}${name}{B>} is NOT verified.`)

    return verdict.ok
  }

  /**
   * Weighs a verdict the way `signer` does: is the package intact, and does
   * what it says of its key hold.
   *
   * @param {Verdict} verdict - What was found
   * @returns {{intact: boolean, holds: boolean, address: string|null, host: string|null}} The judgement
   */
  #judge(verdict) {
    const address = verdict.publicKeyUrl
    const intact = verdict.signature === "good"
      && verdict.manifestProblem === null
      && [
        verdict.changed, verdict.missing, verdict.unlisted, verdict.duplicated,
      ].every(list => list.length === 0)

    return {
      intact,
      holds: intact && (address === null || verdict.listing === "listed"),
      address,
      host: address === null ? null : new URL(address).host,
    }
  }

  /**
   * The `signer --json` report. Whatever happens, it prints one JSON object
   * and nothing else, so a script never has to read anything but JSON.
   *
   * @param {FileObject} mpackageFile - The package to report on
   * @returns {Promise<boolean>} True when the package is intact and everything it says of itself holds
   */
  async #signerJson(mpackageFile) {
    // Null stands for "could not find out", which is every answer until the
    // package has been read.
    const report = {
      file: mpackageFile.name,
      signed: null,
      intact: null,
      fingerprint: null,
      keyType: null,
      publicKeyUrl: null,
      publicKeyHost: null,
      listed: null,
      listedFingerprints: [],
      errorMessage: null,
    }
    let holds = false

    try {
      if(!await mpackageFile.exists)
        throw Sass.new(`No such mpackage '${mpackageFile.path}'.`)

      const verdict = await Signature.verify(
        mpackageFile, null, null, {named: true}
      )
      const judgement = this.#judge(verdict)

      holds = judgement.holds

      Object.assign(report, {
        signed: verdict.signed,
        intact: judgement.intact,
        fingerprint: verdict.signer?.fingerprint ?? null,
        keyType: verdict.signer?.type ?? null,
        publicKeyUrl: judgement.address,
        publicKeyHost: judgement.host,
        // Whether the key is listed is only known once the address was read.
        listed: {listed: true, unlisted: false}[verdict.listing] ?? null,
        listedFingerprints: verdict.listedFingerprints,
        errorMessage: holds ? null : this.#whyNot(verdict),
      })
    } catch(error) {
      // A Sass carries the story from the outside in, ending at the cause.
      report.errorMessage = error.trace?.join(" ") ?? error.message
    }

    process.stdout.write(JSON.stringify(report, null, 2) + "\n")

    return holds
  }

  /**
   * Says in one sentence why a package did not come through `signer` clean,
   * naming the first thing that is wrong.
   *
   * @param {Verdict} verdict - What was found
   * @returns {string} The reason
   */
  #whyNot(verdict) {
    if(!verdict.signed)
      return `The package is not signed.`

    if(verdict.incomplete.length > 0)
      return `The signature is incomplete. Missing: ${verdict.incomplete.join(", ")}`

    if(verdict.signature === "bad")
      return `The signature does not match the manifest.`

    if(verdict.signature !== "good")
      return `The signature cannot be used. ${verdict.signatureDetail}`

    if(verdict.manifestProblem)
      return verdict.manifestProblem

    const files = [
      verdict.changed, verdict.missing, verdict.unlisted, verdict.duplicated,
    ].reduce((count, list) => count + list.length, 0)

    if(files > 0)
      return files === 1
        ? `1 file does not match the manifest.`
        : `${files} files do not match the manifest.`

    if(verdict.listing === "unlisted")
      return `The address the package names does not list its signing key.`

    return `The address the package names could not be read. ${verdict.listingDetail}`
  }

  /**
   * Says whether the signature matches the manifest, and which key made it.
   *
   * @param {Verdict} verdict - What was found
   * @param {Glog} glog - Logger instance for output
   */
  #reportSignature(verdict, glog) {
    const {signature, signer} = verdict

    if(signature === "good") {
      glog.info(c`Signed by the key {<B}${signer.fingerprint}{B>} (${signer.type})`)
      glog.success(`The signature matches the manifest.`)
    } else if(signature === "bad") {
      glog.error(
        `The signature does not match the manifest. One of them was changed `+
        `after signing.`
      )
    } else {
      glog.error(`The signature cannot be used. ${verdict.signatureDetail}`)
    }
  }

  /**
   * Says whether the package's files match the manifest, naming each that does not.
   *
   * @param {Verdict} verdict - What was found
   * @param {Glog} glog - Logger instance for output
   */
  #reportContents(verdict, glog) {
    if(verdict.manifestProblem) {
      glog.error(verdict.manifestProblem)

      return
    }

    const problems = [
      ["Changed since signing", verdict.changed],
      ["Listed in the manifest but missing", verdict.missing],
      ["Not listed in the manifest", verdict.unlisted],
      ["Present more than once", verdict.duplicated],
    ].filter(([, files]) => files.length > 0)

    if(problems.length === 0) {
      const count = verdict.listed
      const files = count === 1 ? "The 1 file matches" : `All ${count} files match`

      glog.success(`${files} the manifest.`)

      return
    }

    for(const [label, files] of problems)
      for(const file of files)
        glog.error(c`${label}: {other}${file}{/}`)
  }

  /**
   * Says whether the signing key is the publisher's, by each way the person
   * checking named the publisher.
   *
   * @param {Verdict} verdict - What was found
   * @param {string|null} fingerprint - The fingerprint asked for, if any
   * @param {string|null} publicKeyUrl - The address asked for, if any
   * @param {Glog} glog - Logger instance for output
   */
  #reportPublisher(verdict, fingerprint, publicKeyUrl, glog) {
    // Without a good signature there is no signer to compare.
    if(!verdict.signer)
      return

    const claimed = verdict.publicKeyUrl

    if(claimed !== null && claimed !== publicKeyUrl)
      glog.info(
        c`The package says its signing key is published at `+
        c`{other}${claimed}{/}. muddy has not checked that address.`
      )

    if(verdict.publisher === "matched")
      glog.success(`The signing key is the one named by --fingerprint.`)
    else if(verdict.publisher === "mismatched")
      glog.error(
        c`The signing key is not the one named by --fingerprint `+
        c`({<B}${fingerprint}{B>}).`
      )

    if(verdict.listing === "listed") {
      glog.success(c`The signing key is listed at {other}${publicKeyUrl}{/}.`)
    } else if(verdict.listing === "unlisted") {
      const count = verdict.listedKeys
      const keys = count === 1 ? "the 1 key" : `the ${count} keys`

      glog.error(
        c`The signing key is not among ${keys} listed at {other}${publicKeyUrl}{/}.`
      )
    } else if(verdict.listing === "unreadable") {
      glog.error(
        c`The keys at {other}${publicKeyUrl}{/} could not be read. `+
        `${verdict.listingDetail}`
      )
    }

    if(verdict.publisher === "unchecked" && verdict.listing === "unchecked")
      glog.error(
        `The publisher was not checked. Anyone can sign a package with a key `+
        `of their own, so consider passing --fingerprint with the fingerprint `+
        `the publisher states, or --public-key-url with the address they `+
        `publish their key at, from a source you trust.`
      )
  }
}
