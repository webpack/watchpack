export = _exports;
/**
 * @template T
 * @typedef {object} TreeNode
 * @property {string} target target
 * @property {TreeNode<T>} parent parent
 * @property {TreeNode<T>[]} children children
 * @property {number} entries number of entries
 * @property {boolean} active true when active, otherwise false
 * @property {T[] | T | undefined} value value
 * @property {boolean=} checked true once checked for being a symlink
 */
/**
 * @template T
 * @param {Map<string, T[] | T>} plan plan
 * @param {number} limit limit
 * @param {((target: string) => boolean)=} isSymlink tells whether a directory is a symlink; a recursive watcher does not follow symlinks below its root, so nothing is merged across one
 * @returns {Map<string, Map<T, string>>} the new plan
 */
declare function _exports<T>(
	plan: Map<string, T[] | T>,
	limit: number,
	isSymlink?: ((target: string) => boolean) | undefined,
): Map<string, Map<T, string>>;
type TreeNode<T> = {
	/**
	 * target
	 */
	target: string;
	/**
	 * parent
	 */
	parent: TreeNode<T>;
	/**
	 * children
	 */
	children: TreeNode<T>[];
	/**
	 * number of entries
	 */
	entries: number;
	/**
	 * true when active, otherwise false
	 */
	active: boolean;
	/**
	 * value
	 */
	value: T[] | T | undefined;
	/**
	 * true once checked for being a symlink
	 */
	checked?: boolean | undefined;
};
declare namespace _exports {
	export { TreeNode };
}
