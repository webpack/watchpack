// Prints the functions with the most self time in .cpuprofile files.
// node summarize-profile.mjs <dir or files...> [--top 25]
import fs from "fs";
import path from "path";

const args = process.argv.slice(2);
const topIdx = args.indexOf("--top");
const top = topIdx === -1 ? 25 : Number(args[topIdx + 1]);
const inputs = args.filter((a, i) => !a.startsWith("--") && i !== topIdx + 1);
const files = inputs.flatMap((p) =>
	fs.statSync(p).isDirectory()
		? fs
				.readdirSync(p)
				.filter((f) => f.endsWith(".cpuprofile"))
				.map((f) => path.join(p, f))
		: [p],
);
for (const file of files) {
	const prof = JSON.parse(fs.readFileSync(file, "utf8"));
	const byId = new Map(prof.nodes.map((n) => [n.id, n]));
	const self = new Map();
	const dt = prof.timeDeltas;
	for (let i = 0; i < prof.samples.length; i++) {
		self.set(prof.samples[i], (self.get(prof.samples[i]) || 0) + (dt[i] || 0));
	}
	const total = dt.reduce((a, b) => a + b, 0);
	const agg = new Map();
	for (const [id, us] of self) {
		const { callFrame: cf } = byId.get(id);
		const where = cf.url
			? `${cf.url.replace(/^.*\/(node_modules|lib|benchmark)\//, "$1/").replace(/^file:\/\//, "")}:${cf.lineNumber + 1}`
			: "";
		const key = `${cf.functionName || "(anonymous)"} ${where}`.trim();
		agg.set(key, (agg.get(key) || 0) + us);
	}
	const rows = [...agg].sort((a, b) => b[1] - a[1]).slice(0, top);
	console.log(
		`\n#### ${path.basename(file)} — ${(total / 1000).toFixed(0)} ms sampled`,
	);
	console.log("| self ms | % | function |\n|---:|---:|---|");
	for (const [key, us] of rows)
		console.log(
			`| ${(us / 1000).toFixed(1)} | ${((us / total) * 100).toFixed(1)} | \`${key}\` |`,
		);
}
