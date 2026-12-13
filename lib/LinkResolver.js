/*
	MIT License https://www.opensource.org/licenses/mit-license.php
	Author Tobias Koppers @sokra
*/
"use strict";

const fs = require("fs");
const path = require("path");

// macOS, Linux, and Windows all rely on these errors
// ENOTDIR: a path below a file, ELOOP: a path through a symlink loop;
// neither of them is a link
const EXPECTED_ERRORS = new Set(["EINVAL", "ENOENT", "ENOTDIR", "ELOOP"]);

// On Windows there is also this error in some cases
if (process.platform === "win32") EXPECTED_ERRORS.add("UNKNOWN");

// POSIX systems go to the parent of where a path really is for a `..` in a
// link; Windows drops the segment before it, as `path.resolve` does
const PARENT_SEGMENT_REGEXP =
	process.platform === "win32" ? null : /(?:^|\/)\.\.(?:\/|$)/;

/**
 * @param {string} target a path
 * @returns {boolean} true when it is a symlink
 */
const isLink = (target) => {
	try {
		fs.readlinkSync(target);
		return true;
	} catch (_err) {
		return false;
	}
};

class LinkResolver {
	constructor() {
		/** @type {Map<string, readonly string[]>} */
		this.cache = new Map();
		// paths being resolved, to stop at a symlink loop
		/** @type {Set<string>} */
		this.resolving = new Set();
		// how often a loop was cut short: a result computed meanwhile misses
		// the links of the loop that were still being resolved
		this.loopCuts = 0;
	}

	/**
	 * @param {string} file path to file or directory
	 * @returns {readonly string[]} array of file and all symlinks contributed in the resolving process (first item is the resolved file)
	 */
	resolve(file) {
		const cacheEntry = this.cache.get(file);
		if (cacheEntry !== undefined) {
			return cacheEntry;
		}
		const parent = path.dirname(file);
		if (parent === file) {
			// At root of filesystem there can't be a link
			const result = Object.freeze([file]);
			this.cache.set(file, result);
			return result;
		}
		if (this.resolving.has(file)) {
			// A symlink loop: the OS gives up with ELOOP, so stop here and keep
			// the links that were followed so far
			this.loopCuts++;
			return Object.freeze([file]);
		}
		const { loopCuts } = this;
		this.resolving.add(file);
		try {
			const result = this._resolve(file, parent);
			// only the outermost call sees all links of a loop
			if (this.loopCuts !== loopCuts && this.resolving.size > 1) {
				this.cache.delete(file);
			}
			return result;
		} finally {
			this.resolving.delete(file);
		}
	}

	/**
	 * @param {string} file path to file or directory
	 * @param {string} parent parent directory of file
	 * @returns {readonly string[]} array of file and all symlinks contributed in the resolving process (first item is the resolved file)
	 */
	_resolve(file, parent) {
		// resolve the parent directory to find links there and get the real path
		const parentResolved = this.resolve(parent);
		let realFile = file;

		// is the parent directory really somewhere else?
		if (parentResolved[0] !== parent) {
			// get the real location of file
			const basename = path.basename(file);
			realFile = path.resolve(parentResolved[0], basename);
		}
		// try to read the link content
		let linkContent;
		try {
			linkContent = fs.readlinkSync(realFile);
		} catch (err) {
			if (
				/** @type {NodeJS.ErrnoException} */
				(err).code &&
				!EXPECTED_ERRORS.has(/** @type {NodeJS.ErrnoException} */ (err).code)
			) {
				throw err;
			}
			// no link
			const result = [...parentResolved];
			result[0] = realFile;
			if (/** @type {NodeJS.ErrnoException} */ (err).code === "ELOOP") {
				// the parent may have resolved to a link of the loop, a link too
				const [loopEntry] = parentResolved;
				if (!result.includes(loopEntry) && isLink(loopEntry)) {
					result.splice(1, 0, loopEntry);
				}
			}
			Object.freeze(result);
			this.cache.set(file, result);
			return result;
		}

		/** @type {Set<string>} */
		const links = new Set();
		// resolve the link content relative to the parent directory
		const resolvedLink = this._resolveLinkContent(
			parentResolved[0],
			linkContent,
			links,
		);

		// recursive resolve the link content for more links in the structure
		const linkResolved = this.resolve(resolvedLink);

		// merge the links of the link content, the link itself and the links
		// of the parent; a link can be followed more than once, e.g. through
		// a loop or a `..`, and is watched once
		/** @type {Set<string>} */
		const resultSet = new Set();
		for (let i = 1; i < linkResolved.length; i++) {
			resultSet.add(linkResolved[i]);
		}
		for (const link of links) resultSet.add(link);
		resultSet.add(realFile);
		for (let i = 1; i < parentResolved.length; i++) {
			resultSet.add(parentResolved[i]);
		}
		resultSet.delete(linkResolved[0]);
		const result = Object.freeze([linkResolved[0], ...resultSet]);
		this.cache.set(file, result);
		return result;
	}

	/**
	 * Resolves the content of a link like the OS does: a `..` goes to the
	 * parent of where the path so far really is, not just one segment back.
	 * @param {string} base real path of the directory holding the link
	 * @param {string} linkContent content of the link
	 * @param {Set<string>} links receives the links followed on the way
	 * @returns {string} the path the link points to
	 */
	_resolveLinkContent(base, linkContent, links) {
		if (
			PARENT_SEGMENT_REGEXP === null ||
			!PARENT_SEGMENT_REGEXP.test(linkContent)
		) {
			return path.resolve(base, linkContent);
		}
		const { root } = path.parse(linkContent);
		let current = root ? path.resolve(root) : base;
		for (const segment of linkContent.slice(root.length).split("/")) {
			if (segment === "" || segment === ".") continue;
			if (segment === "..") {
				const resolved = this.resolve(current);
				for (let i = 1; i < resolved.length; i++) links.add(resolved[i]);
				current = path.dirname(resolved[0]);
			} else {
				current = path.join(current, segment);
			}
		}
		return current;
	}
}

module.exports = LinkResolver;
