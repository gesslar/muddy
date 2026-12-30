import type { FileObject } from "@gesslar/toolkit";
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
    #private;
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
    signer(mpackageFile: FileObject, glog: Glog, options?: {
        json?: boolean;
    }): Promise<boolean>;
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
    run(mpackageFile: FileObject, glog: Glog, options?: {
        fingerprint?: string;
        publicKeyUrl?: string;
    }): Promise<boolean>;
}
//# sourceMappingURL=Verify.d.ts.map