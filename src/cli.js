#! /usr/bin/env node

import c from "@gesslar/colours"
import {Collection, DirectoryObject, FileObject, Glog, Sass} from "@gesslar/toolkit"
import {Argument, Command} from "commander"
import process from "node:process"

import Add from "./Add.js"
import Generate from "./Generate.js"
import Muddy from "./Muddy.js"
import Signature from "./Signature.js"
import Type from "./Type.js"
import Unpack from "./Unpack.js"
import Verify from "./Verify.js"
import Watch from "./Watch.js"
import Version from "./Version.js"

const aliasNames  = ["OK", "INFO", "WARN", "ERR"]
const aliasCodes  = ["{<I}{F064}", "{<I}{F023}", "{<I}{F178}", "{<I}{F166}"]
const kindNames   = ["aliases", "buttons", "keys", "scripts", "timers", "triggers", "other"]
const kindCodes   = ["{<I}{F167}", "{<I}{F073}", "{<I}{F135}", "{<I}{F026}", "{<I}{F223}", "{<I}{F204}", "{<I}{F136}"]

const glogColourNames   = ["success", "info", "warn", "error"]
const glogColourCodes   = ["{F035}", "{F033}", "{F208}", "{F032}"]

void (async() => {
  const opts = {}

  try {
    // Initialize colours aliases
    aliasNames.forEach((e, i) => c.alias.set(e, aliasCodes[i]))
    kindNames.forEach((e, i) => c.alias.set(e, kindCodes[i]))

    // Initialize logging
    const glog = new Glog()
      .withName("MUDDY")
      .withStackTrace()
      .noDisplayName()
      .withColours(await Collection.allocateObject(
        glogColourNames,
        glogColourCodes
      ))
      .withSymbols(await Collection.allocateObject(
        glogColourNames,
        [`•`, `•`, `•`, `•`]
      ))

    const program = new Command("muddy")

    program
      .argument("[directory]", "The project directory containing an 'mfile' file and 'src/' directory.")
      .option("-g, --generate", "Generate a new muddy project skeleton.", false)
      .option("-w, --watch", "Enable watch mode.", false)
      .option("-n, --nerd", "Nerd mode. Advanced error reporting.", false)
      .option("-m, --mfile <path>", "Path to an alternate mfile.")
      .option(
        "--sign <key>",
        "Sign the package with this SSH key file: a private key, or a public key whose private half is in ssh-agent."
      )
      .option(
        "--public-key-url <url>",
        "With --sign: record this https:// address in the package as where your public key is published."
      )
      .option(
        `-a, --add <type>`,
        `Add a new module of the given type (${Type.SINGLE.join(", ")}).`
      )
      .option("--name <name>", "Name for the new module (used with --add).")
      .action(muddy)

    program
      .command("unpack")
      .description("Unpack an .mpackage into a muddy project directory.")
      .addArgument(new Argument("<mpackage>", "Path to the .mpackage file."))
      .addArgument(new Argument("[directory]", "Target project directory (defaults to the package file name)."))
      .option("--no-helper", "Do not emit a <Package>.MuddyHelper.lua watcher script.")
      .option("--readme", "Write the package description to README.md instead of mfile.")
      .action(unpack)

    program
      .command("signer")
      .description("Report who signed a .mpackage: its key, and whether that key is published where the package says.")
      .addArgument(new Argument("<mpackage>", "Path to the .mpackage file."))
      .option("--json", "Print the report as JSON.", false)
      .action(signer)

    program
      .command("verify")
      .description("Check a signed .mpackage: its signature, its contents, and who signed it.")
      .addArgument(new Argument("<mpackage>", "Path to the .mpackage file."))
      .option(
        "--fingerprint <fingerprint>",
        "The publisher's SSH key fingerprint (SHA256:...), from a source you trust."
      )
      .option(
        "--public-key-url <url>",
        "The https:// address the publisher lists their public keys at, from a source you trust."
      )
      .action(verify)

    const versionCmd = program
      .command("version")
      .description("Increment the semantic version (major, minor, or patch)")
      .addArgument(new Argument("<kind>").choices(["major", "minor", "patch"]))
      .addArgument(new Argument("[directory]", "The project directory (defaults to the current one)."))
      .option("--package", "Also sync the version to a sibling package.json.", false)
      .option("--no-warn", "Suppress the warning when --package finds nothing to sync.")
      .action(incrementVersion)

    versionCmd
      .command("current")
      .description("Print the current semantic version")
      .addArgument(new Argument("[directory]", "The project directory (defaults to the current one)."))
      .action(currentVersion)

    versionCmd
      .command("set")
      .description("Set the semantic version to an explicit x.y.z value")
      .addArgument(new Argument("<semver>"))
      .addArgument(new Argument("[directory]", "The project directory (defaults to the current one)."))
      .option("--package", "Also sync the version to a sibling package.json.", false)
      .option("--no-warn", "Suppress the warning when --package finds nothing to sync.")
      .action(setVersion)

    await program.parseAsync()

    async function muddy(directory, options) {
      Object.assign(opts, options)

      const dirArg = directory?.trim() ?? ""
      const cwd = new DirectoryObject(dirArg || ".")

      if(!await cwd.exists) {
        glog.error(`No such directory '${dirArg}'.`)
        process.exit(1)
      }

      if(opts.add) {
        await new Add().run(cwd, glog, opts.add, opts.name)

        return
      }

      if(opts.generate) {
        await new Generate().run(cwd, glog)

        return
      }

      let mfileObject = null

      if(opts.mfile) {
        mfileObject = new FileObject(opts.mfile, cwd)

        if(!await mfileObject.exists) {
          glog.error(`No such mfile '${opts.mfile}'.`)
          process.exit(1)
        }

        if(!await cwd.hasDirectory("src")) {
          glog.error(`'${cwd.path}' is not a valid muddy project directory.`)
          process.exit(1)
        }
      } else {
        if(!(await cwd.hasDirectory("src") && await cwd.hasFile("mfile"))) {
          glog.error(`'${cwd.path}' is not a valid muddy project directory.`)
          process.exit(1)
        }
      }

      if(opts.watch) {
        if(opts.sign)
          glog.warn(
            `Watch mode builds are not signed, so --sign has no effect here. `+
            `Consider running muddy with --sign and without --watch for the `+
            `build you release.`
          )

        await new Watch().run(cwd, glog, mfileObject)
      } else {
        // A key path is relative to where muddy was run, like any other path
        // typed at a shell.
        const sign = opts.sign ? new FileObject(opts.sign) : null
        const publicKeyUrl = opts.publicKeyUrl === undefined
          ? null
          : Signature.publicKeyUrl(opts.publicKeyUrl)

        if(publicKeyUrl !== null && sign === null)
          glog.warn(
            `--public-key-url is recorded in a package's signature, so it has `+
            `no effect without --sign. Consider adding --sign <key file>.`
          )

        await new Muddy().run(cwd, glog, mfileObject, {
          sign, publicKeyUrl: sign === null ? null : publicKeyUrl,
        })
      }
    }

    async function verify(mpackage, options) {
      // Pull in root opts so global flags like --nerd surface to the catch below.
      Object.assign(opts, program.opts())

      const mpackageFile = new FileObject(mpackage, new DirectoryObject("."))

      if(!await mpackageFile.exists) {
        glog.error(`No such mpackage '${mpackage}'.`)
        process.exit(1)
      }

      const fingerprint = options.fingerprint === undefined
        ? null
        : Signature.fingerprint(options.fingerprint)

      // The build has an option of the same name, and commander hands a
      // shared name to whichever command it reaches first.
      const address = options.publicKeyUrl ?? opts.publicKeyUrl
      const publicKeyUrl = address === undefined
        ? null
        : Signature.publicKeyUrl(address)

      const verified = await new Verify().run(
        mpackageFile, glog, {fingerprint, publicKeyUrl}
      )

      if(!verified)
        process.exit(1)
    }

    async function signer(mpackage, options) {
      // Pull in root opts so global flags like --nerd surface to the catch below.
      Object.assign(opts, program.opts())

      const mpackageFile = new FileObject(mpackage, new DirectoryObject("."))

      // With --json the report itself says the file is missing, so that a
      // script reads JSON whatever happens.
      if(!options.json && !await mpackageFile.exists) {
        glog.error(`No such mpackage '${mpackage}'.`)
        process.exit(1)
      }

      if(!await new Verify().signer(mpackageFile, glog, {json: options.json}))
        process.exit(1)
    }

    async function unpack(mpackage, directory, options) {
      // Pull in root opts so global flags like --nerd surface to the catch below.
      Object.assign(opts, program.opts())

      const cwd = new DirectoryObject(".")
      const mpackageFile = new FileObject(mpackage, cwd)

      if(!await mpackageFile.exists) {
        glog.error(`No such mpackage '${mpackage}'.`)
        process.exit(1)
      }

      const target = directory?.trim() || mpackageFile.module
      const projectDirectory = new DirectoryObject(target)

      await new Unpack().run(mpackageFile, projectDirectory, glog, {
        helper: options.helper,
        readme: options.readme,
      })
    }

    async function incrementVersion(kind, directory, options, command) {
      // Pull in root opts so global flags like --nerd surface to the catch below.
      Object.assign(opts, program.opts())
      // --package / --no-warn may be declared on this command or its parent; merge both.
      const merged = command.optsWithGlobals()
      await Version.increment(kind, glog, {
        ...await versionTarget(directory, merged.mfile),
        syncPackage: merged.package,
        warn: merged.warn,
      })
    }

    async function currentVersion(directory, options, command) {
      Object.assign(opts, program.opts())
      await Version.current(
        await versionTarget(directory, command.optsWithGlobals().mfile)
      )
    }

    async function setVersion(newVersion, directory, options, command) {
      Object.assign(opts, program.opts())
      // --package / --no-warn may be declared on this command or its parent; merge both.
      const merged = command.optsWithGlobals()
      await Version.set(newVersion, glog, {
        ...await versionTarget(directory, merged.mfile),
        syncPackage: merged.package,
        warn: merged.warn,
      })
    }

    /**
     * Resolves the project directory and any --mfile for the version commands
     * the same way the build does: --mfile is relative to the project.
     *
     * @param {string} [directory] - The directory argument, if given
     * @param {string} [mfile] - The --mfile path, if given
     * @returns {Promise<{project: DirectoryObject, mfile?: FileObject}>}
     */
    async function versionTarget(directory, mfile) {
      const dirArg = directory?.trim() ?? ""
      const project = new DirectoryObject(dirArg || ".")

      if(!await project.exists) {
        glog.error(`No such directory '${dirArg}'.`)
        process.exit(1)
      }

      return mfile
        ? {project, mfile: new FileObject(mfile, project)}
        : {project}
    }
  } catch(error) {
    Sass.from(error, "Starting muddy.").report(opts.nerd ?? false)
    process.exit(1)
  }
})()
