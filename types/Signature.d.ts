import { DirectoryObject } from "@gesslar/toolkit";
import type { FileObject } from "@gesslar/toolkit";
export type Verdict = {
    /**
     * - True only when every check passed
     */
    ok: boolean;
    /**
     * - Whether the package carries a signature at all
     */
    signed: boolean;
    /**
     * - Signature files the package lacks
     */
    incomplete: Array<string>;
    /**
     * - Result of checking the signature against the manifest
     */
    signature: "good" | "bad" | "unusable" | null;
    /**
     * - Why the signature is bad or unusable
     */
    signatureDetail: string | null;
    /**
     * - The key that signed, when the signature is good
     */
    signer: {
        fingerprint: string;
        type: string;
    } | null;
    /**
     * - How the signer compares with the fingerprint asked for
     */
    publisher: "matched" | "mismatched" | "unchecked";
    /**
     * - Whether the signer is among the keys published at the address asked for
     */
    listing: "listed" | "unlisted" | "unreadable" | "unchecked";
    /**
     * - Why the published keys could not be read
     */
    listingDetail: string | null;
    /**
     * - How many keys the address lists
     */
    listedKeys: number;
    /**
     * - The fingerprint of each key the address lists
     */
    listedFingerprints: Array<string>;
    /**
     * - Why the manifest could not be used
     */
    manifestProblem: string | null;
    /**
     * - Where the package says its signing key is published. A claim by whoever signed, which nothing here has checked
     */
    publicKeyUrl: string | null;
    /**
     * - How many files the manifest lists
     */
    listed: number;
    /**
     * - Listed files whose content differs
     */
    changed: Array<string>;
    /**
     * - Listed files the package lacks
     */
    missing: Array<string>;
    /**
     * - Files the manifest does not list
     */
    unlisted: Array<string>;
    /**
     * - Paths the archive holds more than once
     */
    duplicated: Array<string>;
};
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
    #private;
    static DIRECTORY: string;
    static MANIFEST: string;
    static SIGNATURE: string;
    static VERSION: number;
    static ALGORITHM: string;
    /**
     * What the signature says it is for. ssh-keygen refuses a signature made
     * for any other purpose, so one made for a git commit cannot be passed off
     * as a package signature.
     */
    static NAMESPACE: string;
    /**
     * How long to wait for ssh-keygen when it has nothing to ask anyone.
     *
     * Windows' own ssh-keygen, run in an SSH session that has no terminal, does
     * not exit after an error and does not read piped input. (At a terminal, and
     * on GitHub's Windows runners, it does both.) A limit turns that into a
     * failure with a reason.
     */
    static PATIENCE: number;
    /**
     * The most a list of published keys may hold, in bytes. A real one is a few
     * hundred per key.
     */
    static LISTING_LIMIT: number;
    /** How many redirects are followed on the way to a list of published keys. */
    static REDIRECT_LIMIT: number;
    /**
     * Reads an SSH key fingerprint as typed, with or without its `SHA256:`
     * prefix.
     *
     * @param {string} input - The fingerprint as given on the command line
     * @returns {string} The fingerprint with its `SHA256:` prefix
     * @throws {Sass} If the input is not a SHA-256 key fingerprint
     */
    static fingerprint(input: string): string;
    /**
     * Reads the address of a published public key as typed.
     *
     * @param {string} input - The address as given on the command line
     * @returns {string} The address
     * @throws {Sass} If the input is not an https:// address
     */
    static publicKeyUrl(input: string): string;
    /**
     * Confirms that ssh-keygen is installed and can read the key, so a build
     * that cannot sign stops before it does any work.
     *
     * @param {FileObject} keyFile - The signing key's file
     * @returns {Promise<string>} The key's fingerprint
     * @throws {Sass} If ssh-keygen is missing or the file is not a key
     */
    static assertCanSign(keyFile: FileObject): Promise<string>;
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
    static sign(workDirectory: DirectoryObject, keyFile: FileObject, packageName: string, publicKeyUrl?: string | null): Promise<number>;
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
    static verify(mpackageFile: FileObject, fingerprint: string | null, publicKeyUrl?: string | null, options?: {
        named?: boolean;
    }): Promise<Verdict>;
}
//# sourceMappingURL=Signature.d.ts.map