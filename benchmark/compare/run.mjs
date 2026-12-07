// Compares watchpack with chokidar. Usage:
//   node run.mjs [--sizes small,large] [--libs watchpack,chokidar,chokidar4]
//                [--modes tree,files] [--repeat 3] [--poll 0] [--out results]
//                [--profile]   (also writes CPU profiles of watchpack runs)
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name, def) => {
	const i = args.indexOf(`--${name}`);
	return i === -1 ? def : args[i + 1];
};
const SIZES = {
	// directories (spread over depth 3) x files per directory
	small: { dirs: 100, files: 10 },
	medium: { dirs: 500, files: 20 },
	large: { dirs: 2000, files: 25 },
};
const sizes = arg("sizes", "small,medium,large").split(",");
const libs = arg("libs", "watchpack,chokidar,chokidar4").split(",");
const modes = arg("modes", "tree,files").split(",");
const repeat = Number(arg("repeat", "3"));
const polls = arg("poll", "0").split(",").map(Number);
const outDir = path.resolve(arg("out", path.join(here, "results")));
const profile = args.includes("--profile");
fs.mkdirSync(outDir, { recursive: true });

const fixtureBase = fs.mkdtempSync(path.join(os.tmpdir(), "wp-compare-"));

const makeTree = (name, { dirs, files }) => {
	const root = path.join(fixtureBase, name);
	// a tree of depth 3 like a source tree: a / b / c
	const fanout = Math.ceil(Math.cbrt(dirs));
	let made = 0;
	for (let a = 0; a < fanout && made < dirs; a++) {
		for (let b = 0; b < fanout && made < dirs; b++) {
			for (let c = 0; c < fanout && made < dirs; c++, made++) {
				const dir = path.join(root, `a${a}`, `b${b}`, `c${c}`);
				fs.mkdirSync(dir, { recursive: true });
				for (let f = 0; f < files; f++) {
					fs.writeFileSync(path.join(dir, `file${f}.js`), `// ${f}\n`);
				}
			}
		}
	}
	return root;
};

const median = (values) => {
	const v = values
		.filter((x) => typeof x === "number" && !Number.isNaN(x))
		.sort((a, b) => a - b);
	return v.length ? v[Math.floor(v.length / 2)] : Number.NaN;
};

const results = [];
try {
	for (const size of sizes) {
		const root = makeTree(size, SIZES[size]);
		const fileCount = SIZES[size].dirs * SIZES[size].files;
		for (const poll of polls) {
			// polling a large tree is slow for every library
			if (poll && size === "large") continue;
			for (const mode of modes) {
				for (const lib of libs) {
					const runs = [];
					for (let r = 0; r < repeat; r++) {
						const nodeArgs = ["--expose-gc"];
						if (profile && lib === "watchpack" && r === 0) {
							nodeArgs.push(
								"--cpu-prof",
								"--cpu-prof-dir",
								path.join(outDir, "profiles"),
								"--cpu-prof-name",
								`${process.platform}-${lib}-${mode}-${size}${poll ? `-poll${poll}` : ""}.cpuprofile`,
							);
						}
						const opts = {
							lib,
							mode,
							root,
							poll,
							burst: Math.min(500, fileCount),
						};
						try {
							const out = execFileSync(
								process.execPath,
								[
									...nodeArgs,
									path.join(here, "scenario.mjs"),
									JSON.stringify(opts),
								],
								{ encoding: "utf8", timeout: 600000, maxBuffer: 1 << 26 },
							);
							runs.push(JSON.parse(out.trim().split("\n").pop()));
						} catch (err) {
							runs.push({ error: String(err.message || err).slice(0, 300) });
						}
					}
					const ok = runs.filter((r) => !r.error);
					const row = {
						platform: process.platform,
						size,
						files: fileCount,
						dirs: SIZES[size].dirs,
						mode,
						lib,
						poll: poll || false,
						runs: ok.length,
						errors: runs.filter((r) => r.error).map((r) => r.error),
					};
					for (const key of [
						"readyMs",
						"readyCpuMs",
						"heapMB",
						"rssMB",
						"idleCpuPct",
						"latencyMedianMs",
						"latencyP95Ms",
						"latencyMissed",
						"burstMs",
						"burstCpuMs",
						"burstMissed",
						"closeMs",
						"osWatchers",
						"burstFiles",
					]) {
						row[key] = median(ok.map((r) => r[key]));
					}
					row.handles = ok[0] && ok[0].handles;
					results.push(row);
					console.error(
						`${process.platform} ${size} ${mode}${poll ? ` poll${poll}` : ""} ${lib}: ready ${row.readyMs.toFixed(0)}ms heap ${row.heapMB.toFixed(1)}MB latency ${row.latencyMedianMs.toFixed(1)}ms burst ${row.burstMs.toFixed(0)}ms${row.errors.length ? ` errors: ${row.errors.length}` : ""}`,
					);
				}
			}
		}
	}
} finally {
	fs.rmSync(fixtureBase, { recursive: true, force: true });
}

const name = `${process.platform}-${process.arch}`;
fs.writeFileSync(
	path.join(outDir, `${name}.json`),
	JSON.stringify(
		{
			node: process.version,
			cpus: os.cpus().length,
			cpu: os.cpus()[0] && os.cpus()[0].model,
			results,
		},
		null,
		2,
	),
);

const fmt = (x, d = 0) =>
	typeof x === "number" && !Number.isNaN(x) ? x.toFixed(d) : "–";
const lines = [
	`### ${name} (Node ${process.version}, ${os.cpus().length} CPUs)`,
	"",
	"| size | mode | poll | lib | ready ms | ready CPU ms | heap MB | RSS MB | idle CPU % | latency p50 / p95 ms | burst ms (files) | burst CPU ms | missed | close ms | OS watchers |",
	"|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
];
for (const r of results) {
	lines.push(
		`| ${r.size} (${r.files}) | ${r.mode} | ${r.poll || "–"} | ${r.lib} | ${fmt(r.readyMs)} | ${fmt(r.readyCpuMs)} | ${fmt(r.heapMB, 1)} | ${fmt(r.rssMB)} | ${fmt(r.idleCpuPct, 1)} | ${fmt(r.latencyMedianMs, 1)} / ${fmt(r.latencyP95Ms, 1)} | ${fmt(r.burstMs)} (${fmt(r.burstFiles)}) | ${fmt(r.burstCpuMs)} | ${fmt((r.latencyMissed || 0) + (r.burstMissed || 0))} | ${fmt(r.closeMs, 1)} | ${fmt(r.osWatchers)} |`,
	);
}
fs.writeFileSync(path.join(outDir, `${name}.md`), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
