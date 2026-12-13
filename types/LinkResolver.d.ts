export = LinkResolver;
declare class LinkResolver {
    /** @type {Map<string, readonly string[]>} */
    cache: Map<string, readonly string[]>;
    /** @type {Set<string>} */
    resolving: Set<string>;
    loopCuts: number;
    /**
     * @param {string} file path to file or directory
     * @returns {readonly string[]} array of file and all symlinks contributed in the resolving process (first item is the resolved file)
     */
    resolve(file: string): readonly string[];
    /**
     * @param {string} file path to file or directory
     * @param {string} parent parent directory of file
     * @returns {readonly string[]} array of file and all symlinks contributed in the resolving process (first item is the resolved file)
     */
    _resolve(file: string, parent: string): readonly string[];
    /**
     * Resolves the content of a link like the OS does: a `..` goes to the
     * parent of where the path so far really is, not just one segment back.
     * @param {string} base real path of the directory holding the link
     * @param {string} linkContent content of the link
     * @param {Set<string>} links receives the links followed on the way
     * @returns {string} the path the link points to
     */
    _resolveLinkContent(base: string, linkContent: string, links: Set<string>): string;
}
