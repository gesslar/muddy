// Throwaway: times each ssh-keygen call muddy would make, on a CI runner.
// Every step has an 8 second limit, so a call that never exits shows as HUNG.
import {spawn, spawnSync} from "node:child_process"
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import os from "node:os"
import path from "node:path"
import process from "node:process"

const d = mkdtempSync(path.join(os.tmpdir(), "ssh-keygen-probe-"))
const manifest = Buffer.from("{\"version\":1}")
let hung = 0

function step(label, exe, args, stdin) {
  return new Promise(resolve => {
    const input = Buffer.isBuffer(stdin) ? stdin : null
    const child = spawn(exe, args, {cwd: d, stdio: [input ? "pipe" : stdin, "pipe", "pipe"]})
    let text = ""
    let done = false

    const finish = result => {
      if(done)
        return

      done = true
      clearTimeout(timer)
      console.log(`${label}: ${result} :: ${text.replace(/\s+/g, " ").slice(0, 100)}`)
      resolve()
    }

    const timer = setTimeout(() => {
      hung++
      child.kill()
      finish("HUNG (stopped after 8s)")
    }, 8000)

    child.stdout.on("data", t => { text += t })
    child.stderr.on("data", t => { text += t })
    child.on("error", e => finish(`error ${e.code}`))
    child.on("close", code => finish(`exit ${code}`))

    if(input) {
      child.stdin.on("error", () => {})
      child.stdin.end(input)
    }
  })
}

const builds = [["first on PATH", "ssh-keygen"]]

if(process.platform === "win32") {
  builds.push(["Windows' own", "C:\\Windows\\System32\\OpenSSH\\ssh-keygen.exe"])
  builds.push(["Git for Windows'", "C:\\Program Files\\Git\\usr\\bin\\ssh-keygen.exe"])
}

console.log(`platform ${process.platform}, node ${process.version}, stdin is a terminal: ${Boolean(process.stdin.isTTY)}, stdout is a terminal: ${Boolean(process.stdout.isTTY)}`)

const finder = process.platform === "win32" ? "where" : "which"
console.log(`${finder} ssh-keygen: ${spawnSync(finder, ["ssh-keygen"], {encoding: "utf8"}).stdout.trim().split(/\r?\n/).join(" ; ")}`)
console.log(`ssh -V: ${spawnSync("ssh", ["-V"], {encoding: "utf8"}).stderr.trim()}`)

let n = 0

for(const [name, exe] of builds) {
  if(exe !== "ssh-keygen" && !existsSync(exe)) {
    console.log(`--- ${name} (${exe}): not present`)
    continue
  }

  console.log(`--- ${name} (${exe})`)

  const key = `key${++n}`
  const lone = `lone${n}`

  await step("make a key", exe, ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", key], "ignore")

  let pub = ""

  try {
    pub = readFileSync(path.join(d, `${key}.pub`), "utf8").trim().split(" ").slice(0, 2).join(" ")
    mkdirSync(path.join(d, lone), {recursive: true})
    copyFileSync(path.join(d, `${key}.pub`), path.join(d, lone, "only.pub"))
  } catch {
    console.log("no key was made, skipping this build")
    continue
  }

  writeFileSync(path.join(d, "allowed"), `signer ${pub}\n`)
  writeFileSync(path.join(d, "manifest.json"), manifest)
  writeFileSync(path.join(d, "m2.json"), manifest)

  for(const [how, stdin] of [["stdin ignored", "ignore"], ["stdin inherited", "inherit"]]) {
    rmSync(path.join(d, "manifest.json.sig"), {force: true})
    rmSync(path.join(d, "m2.json.sig"), {force: true})
    await step(`fingerprint of a key, ${how}`, exe, ["-l", "-E", "sha256", "-f", key], stdin)
    await step(`fingerprint of a non-key (an error), ${how}`, exe, ["-l", "-E", "sha256", "-f", "manifest.json"], stdin)
    await step(`sign, ${how}`, exe, ["-Y", "sign", "-f", key, "-n", "mpackage", "manifest.json"], stdin)
    await step(`sign with a lone public key (an error), ${how}`, exe, ["-Y", "sign", "-f", `${lone}/only.pub`, "-n", "mpackage", "m2.json"], stdin)
  }

  await step("verify, manifest piped in", exe, ["-Y", "verify", "-f", "allowed", "-I", "signer", "-n", "mpackage", "-s", "manifest.json.sig"], manifest)
  await step("check-novalidate, manifest piped in", exe, ["-Y", "check-novalidate", "-n", "mpackage", "-s", "manifest.json.sig"], manifest)
}

console.log(`=== ${hung} call(s) hung`)
process.exit(0)
