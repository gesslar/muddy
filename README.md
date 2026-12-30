# muddy

<p align="center">
  <img src="mud-128.png" alt="muddy logo">
</p>

**Documentation and getting started: [muddy.gesslar.io](https://muddy.gesslar.io/)**

The site has installation, a quick start, the guides, and every setting a
project can have, buttons included.

HEY!

_HEY!_

Do you love [muddler](https://github.com/demonnic/muddler)?? ME TOO!!! If you
_don't_, then you it only stands to reason that you are entirely ignorant of
the amazing work of [@demonnic](https://github.com/demonnic). And that is
inexcusable. Because _he is a god_ and you need to worship at the altar that is
his amazing work.

That said, I wish it weren't written in Java, cos I can't help. `:'(`

But I know a few bars of [JavaScript](https://www.javascript.com/).

I have tried to make **muddy** work as closely to **muddler** as I could.
Maybe it worked, maybe I failed miserably. idfk, it _Works on My Computer™_.

My version is a clean-room implementation and I haven't even peeked at
demonnic's, because, frankly, as implicated above, I am woefully inadequate
for the Java. Which, honestly? I'm fine with.

So, if you want to use **muddy**, the syntax is the same. The structure it
expects is the same. The output is... errr, probably... the same... ish?

I'm not gonna re-teach you how to use an identical cli-based thing, when,
to repeat, the amazing god that is demonnic has already strived... strove...
striven? to do it already and it's great.

The only difference between invoking **muddy** over **muddler** is the cli.

## Immediate Invocation

```shell
npx @gesslar/muddy --help
```

## Install as a dependency, if you want, you don't have to

```shell
npm i -D @gesslar/muddy
```

## Features unique to muddy

### Add modules

muddy can scaffold new modules directly from the command line using `--add`.
This creates the type directory (if needed), adds an entry to the `{type}.json`
with all available fields from the schema pre-filled, and creates an empty
`.lua` file — ready for you to fill in.

```shell
# Add a named script
muddy . --add script --name "My Script"

# Add an alias with auto-generated temp name (new_alias_1, new_alias_2, ...)
muddy . --add alias

# Short form
muddy . -a trigger --name "Health Warning"
```

Valid types: `alias`, `button`, `key`, `script`, `timer`, `trigger`.

### Ignore patterns

muddy supports an `ignore` field in your `mfile` that lets you exclude files
from both module collection and resource injection. This is not available in
muddler.

Add an `ignore` array to your `mfile` with glob patterns:

```json
{
  "package": "MyPackage",
  "version": "1.0.0",
  "ignore": ["**/drafts/**", "**/wip/**", "**/experimental_*"]
}
```

Patterns are matched against relative paths within `src/`. They apply to:

- **Module collection** — any `scripts.json`, `aliases.json`, etc. matching an
  ignore pattern will be skipped entirely, along with their associated Lua files.
- **Resource injection** — any files under `src/resources/` matching an ignore
  pattern will not be copied into the `.mpackage`.

Standard glob syntax is supported (e.g. `*`, `**`, `?`). If `ignore` is omitted
or empty, all files are included as usual.

### Watch mode

Run muddy with `-w` (or `--watch`) to build once and then rebuild
automatically whenever a file in `src/` or your `mfile` changes.

```shell
muddy . --watch
```

While watch mode is running, a few keys are available:

- **`r`** — force a rebuild immediately, without waiting for a file change.
- **`Ctrl+C`** / **`Ctrl+D`** — quit watch mode and restore the terminal.
  **`q`** is a convenience alias for the same.

### Version management

muddy can bump, print, or set the semantic version in your `mfile` directly,
without the clean-tree-and-commit requirements of `npm version`.

```shell
# Bump
muddy version patch          # 1.2.3 -> 1.2.4
muddy version minor          # 1.2.3 -> 1.3.0
muddy version major          # 1.2.3 -> 2.0.0

# Print the current version (plain stdout — friendly to $(…) capture)
muddy version current

# Set explicitly
muddy version set 4.5.6

# Keep a sibling package.json in sync with the version just written
muddy version patch --package
muddy version set 4.5.6 --package
```

The mfile is rewritten in place via a targeted regex, so existing formatting
(quote style, spacing, key order) is preserved. No git commit or tag is
created — that's left entirely up to you.

Pass `--package` to also write the new version into a `package.json` in the
same directory, using the same formatting-preserving rewrite. If there's no
`package.json` (or it has no `version` key), the mfile is still bumped and you
get a warning that nothing was synced; add `--no-warn` to suppress it.

### Unpack an mpackage

**muddy** also runs in reverse: hand it a built `.mpackage` and it explodes it
back into an editable muddy project — `src/<type>/` definitions, their `.lua`
files, nested folders, resources, and a reconstructed `mfile`. Muddy, but
backwards. (Yes, a bit like [DeMuddler](https://github.com/Edru2/DeMuddler) —
imitation is the sincerest form, and all that.)

```shell
# Unpack into ./MyPackage (named after the .mpackage)
muddy unpack MyPackage.mpackage

# ...or into a directory you name
muddy unpack MyPackage.mpackage some/where
```

It reconstructs the project the way you'd expect — definitions, scripts,
load-order within each list, folders, resources, and metadata all come back —
including pattern types, key chords, trigger highlights, and event handlers.
Edit and rebuild like any muddy project.

Two conveniences come along for the ride:

- **A ready-to-go helper.** By default, unpack drops a
  `<Package>.MuddyHelper.lua` beside your `mfile`, pre-wired to the directory you
  just unpacked into. Plunk it into Mudlet (below the [Muddy](#muddy-the-mpackage)
  package in the Scripts tree) and you're hot-reloading immediately — no
  hand-rolled watcher required. Pass `--no-helper` to skip it. _If you don't
  know what I'm talking about, maybe it's because you haven't read ahead. But
  everything will be okay, because once you've read the next section, you can
  reverse engineer your brain to complete understanding. This is by design. Are
  you wanting more? There's more._
- **Sensible description handling.** The build folds `mfile.description` (or, if
  it's empty, your `README.md`) into the package, and the two are
  indistinguishable afterwards. By default the description is restored verbatim
  into `mfile`; if it's really docs, pass `--readme` to write it to `README.md`
  instead. By intent, never by guesswork.

### Sign and verify packages

**muddy** can sign the package it builds, so that anyone who downloads it can
check two things: that it came from you, and that nobody changed it on the way.
It signs with an SSH key, using the `ssh-keygen` that already ships with
Windows, macOS and Linux. If you push to GitHub over SSH, you have a key
already.

```shell
# Sign with a private key file
muddy --sign ~/.ssh/id_ed25519

# ...or with a public key file, when ssh-agent holds the private half
muddy --sign ~/.ssh/id_ed25519.pub
```

A signed package carries two extra files. Mudlet installs the package as usual
and takes no notice of them.

```text
MyPackage.mpackage
├── config.lua
├── MyPackage.xml
├── ...
└── META-INF/
    ├── manifest.json    the SHA-256 of every other file in the package
    └── signature.sig    your key's signature of manifest.json
```

A few things worth knowing:

- **Asking for a signature means getting one.** If the key is missing, locked
  with nobody to type the passphrase, or otherwise unusable, the build fails
  and writes no package. A release never goes out quietly unsigned.
- **Nothing signs unless you ask.** Without `--sign` the build is exactly what
  it always was, so a contributor who clones your project builds it without
  your key.
- **Watch mode does not sign.** Those builds are for your own Mudlet.
- **Unpack leaves the signature behind.** It describes the package that was
  released, and a rebuild is a different package.

#### Publish your fingerprint

A signature is only useful if people know which key to expect. Print your key's
fingerprint and put it somewhere your users already trust: your README, your
website, a release page.

```shell
ssh-keygen -lf ~/.ssh/id_ed25519.pub
# 256 SHA256:Lz7OAUFOXcr3bM77ZlxiRcXyPyxzMbeqPmmTcRN7Jgk you@example (ED25519)
```

The `SHA256:...` part is the fingerprint. Whether you use one key for
everything you publish or a key for each project is up to you. The build also
prints the fingerprint of the key it signs with.

#### Say where your key is published

A package holds the key that signed it, and nothing about whose key that is.
If you publish your public key at an address, you can have the package name
that address:

```shell
muddy --sign ~/.ssh/id_ed25519 --public-key-url https://example.org/keys.pub
```

The address goes into the manifest, so your signature covers it and nobody can
change it afterwards. It tells a person or a program checking the package where
to look: fetch the address, and see whether the key that signed the package is
one of the keys listed there.

- **Any `https://` address you control works.** A file on your own website, or
  a key file in a repository. A code host's page for your account, such as
  `https://github.com/<you>.keys`, works only for a key you also log in with:
  GitHub leaves keys added for signing alone off that page.
- **The file is one public key per line**, the way `ssh-keygen` writes a `.pub`
  file. Listing more than one lets you change keys: packages signed with the
  old one keep passing while it stays listed.
- **The address is a claim, and the address is what gets judged.** A forger can
  sign a package with a key of their own and name an address of their own. What
  they cannot do is put their key at yours.

`muddy verify` shows the address a package names, and does not fetch it on the
package's say-so. Whose key to expect is for the person checking to say.
`muddy signer` is the command that follows the address, and it reports what it
finds without calling the package verified.

#### Verify a package

```shell
muddy verify MyPackage.mpackage --fingerprint SHA256:Lz7OAUFOXcr3bM77ZlxiRcXyPyxzMbeqPmmTcRN7Jgk
```

`verify` passes, and exits with `0`, only when all of these hold:

1. The signature matches the manifest.
2. Every file the manifest lists is there, with the same content.
3. The package holds no file the manifest does not list.
4. The key that signed it has the fingerprint you gave.

The fourth is the one that matters most. Anyone can sign a package with a key
of their own, and it will pass the first three. So without `--fingerprint`,
`verify` tells you which key signed the package and that its files are intact,
and then fails, because nobody has said whose key to expect. Get the
fingerprint from the publisher, and not from the package.

If the publisher lists their public keys at an address, you can name the
address instead of a fingerprint:

```shell
muddy verify MyPackage.mpackage --public-key-url https://example.org/keys.pub
```

`verify` fetches that page and passes the package only when the key that signed
it is one of the keys listed there. The address must be `https://`, and so must
every address it redirects through. Like the fingerprint, it has to come from
you: an address you recognise as the publisher's. Given both options, both must
hold.

#### See who signed a package

`verify` needs you to say whose key to expect. When you have nothing to go on
but the package, `signer` reports what the package says of itself, and tests
it:

```shell
muddy signer MyPackage.mpackage
# Signed by the key SHA256:Lz7OAUFOXcr3bM77ZlxiRcXyPyxzMbeqPmmTcRN7Jgk (ssh-ed25519)
# The signature matches the manifest.
# All 5 files match the manifest.
# The package says that key is published at https://example.org/keys.pub
# That address lists the key.
# MyPackage.mpackage was signed by whoever publishes at example.org. Whether
# that is the publisher you expect is yours to judge.
```

It fetches the address the package names and looks for the signing key there.
A forger can sign a package and name an address, but only an address of their
own, so the name in the last line is the thing to read. `signer` never calls a
package verified. It exits with `0` when the package is intact and its key is
where it says, or when the package names no address at all.

For a script, `--json` prints the same findings and nothing else:

```shell
muddy signer MyPackage.mpackage --json
```

```json
{
  "file": "MyPackage.mpackage",
  "signed": true,
  "intact": true,
  "fingerprint": "SHA256:Lz7OAUFOXcr3bM77ZlxiRcXyPyxzMbeqPmmTcRN7Jgk",
  "keyType": "ssh-ed25519",
  "publicKeyUrl": "https://example.org/keys.pub",
  "publicKeyHost": "example.org",
  "listed": true,
  "listedFingerprints": ["SHA256:Lz7OAUFOXcr3bM77ZlxiRcXyPyxzMbeqPmmTcRN7Jgk"],
  "errorMessage": null
}
```

`errorMessage` is `null` exactly when the command exits with `0`. Otherwise it
says in a sentence what is wrong, such as "The address the package names could
not be read. The server answered 404." A `null` anywhere else means muddy could
not find out. `listed` is `null` when the package names no address or the
address could not be read, and `signed` and `intact` are `null` when the file
could not be read as a package at all.

A script that reads `publicKeyUrl` here and hands it straight back to `verify`
has checked nothing, since a forger's package names the forger's address.
Compare it with an address you already trust.

#### Sign in CI

Store a private key with no passphrase as a secret, write it to a file that
only the job can read, and point `--sign` at it. On GitHub Actions:

```yaml
- name: Build and sign the package
  env:
    SIGNING_KEY: ${{ secrets.SIGNING_KEY }}
  run: |
    umask 077
    printf '%s\n' "$SIGNING_KEY" > "$RUNNER_TEMP/signing-key"
    npx --yes @gesslar/muddy --sign "$RUNNER_TEMP/signing-key"
    rm "$RUNNER_TEMP/signing-key"
```

Consider a key made only for signing releases, so the one in CI is not also the
one that logs into your servers:

```shell
ssh-keygen -t ed25519 -N "" -C "" -f release-signing-key
```

#### Check one without muddy

The signature is a plain OpenSSH signature, so `ssh-keygen` can check it and
show the key that made it. Comparing the files against the manifest is the part
`muddy verify` adds.

```shell
unzip -q MyPackage.mpackage -d pkg && cd pkg
ssh-keygen -Y check-novalidate -n mpackage -s META-INF/signature.sig < META-INF/manifest.json
# Good "mpackage" signature with ED25519 key SHA256:Lz7OAUFO...
```

## Muddy the mpackage

You can also hot-reload your packages in Mudlet by installing the Muddy
mpackage. Edit your source, rebuild it, or let it rebuild automatically in
watch mode, and Muddy will see it, uninstall your current package, and then
reinstall it for you. Neat, huh?

To install, simply run:

```lua
lua installPackage("https://github.com/gesslar/Muddy/releases/latest/download/Muddy.mpackage")
```

Once installed in Mudlet, open the package manager (Alt-O) and check out the
documentation to see how to use it!

## Post Hocktuah

Also, shout out to [@Edru2](https://github.com/Edru2) for
[DeMuddler](https://github.com/Edru2/DeMuddler) which is just sex on a stick.

Which is exactly how everybody likes their sex, yes? Yes. Okay.

## Postmate

_did you know there's a javascript.com?? I just found that out. holy shit._

## License

`@gesslar/muddy` is released under the [0BSD](LICENSE.txt).

This package includes or depends on third-party components under their own
licenses:

| Dependency | License |
| --- | --- |
| [@gesslar/actioneer](https://github.com/gesslar/actioneer) | 0BSD |
| [@gesslar/colours](https://github.com/gesslar/colours) | 0BSD |
| [@gesslar/toolkit](https://github.com/gesslar/toolkit) | 0BSD |
| [adm-zip](https://github.com/cthackers/adm-zip) | MIT |
| [chokidar](https://github.com/paulmillr/chokidar) | MIT |
| [commander](https://github.com/tj/commander.js) | MIT |
| [xmlbuilder2](https://github.com/oozcitak/xmlbuilder2) | MIT |
