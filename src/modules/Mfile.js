const Mfile = new Object()

Mfile.FIELDS = Object.freeze([
  "package", "title", "description", "version", "author", "icon",
  "dependencies", "outputFile", "ignore",
])

Mfile.MFILE_TO_CONFIG = Object.freeze(new Map([
  ["package", "mpackage"],
  ["author", "author"],
  ["icon", "icon"],
  ["description", "description"],
  ["version", "version"],
  ["title", "title"],
  ["dependencies", "dependencies"],
]))

// Inverse of MFILE_TO_CONFIG (config.lua key -> mfile field), used when
// unpacking. Derived from the two constants above so there is a single source
// of truth: FIELDS supplies the order, MFILE_TO_CONFIG supplies the mapping.
Mfile.CONFIG_TO_MFILE = Object.freeze(new Map(
  Mfile.FIELDS
    .filter(field => Mfile.MFILE_TO_CONFIG.has(field))
    .map(field => [Mfile.MFILE_TO_CONFIG.get(field), field])
))

/**
 * Reads the packages an mfile says this one depends on. The mfile gives them
 * as muddler does, in one comma-separated string; a list of names is taken as
 * well.
 *
 * @param {unknown} value - The mfile's `dependencies`.
 * @returns {Array<string> | null} The package names, or null when the value is
 *   neither a string nor a list of strings.
 */
Mfile.dependencyNames = value => {
  const listed = typeof value === "string" ? value.split(",") : value

  if(!Array.isArray(listed) || listed.some(name => typeof name !== "string"))
    return null

  return listed.map(name => name.trim()).filter(Boolean)
}

export default Mfile
