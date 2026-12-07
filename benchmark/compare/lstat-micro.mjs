// What reading the stats of many files costs: async fs.lstat through the
// libuv thread pool against lstatSync, also per directory with a yield in
// between, as a watcher would do it. Prints a markdown table.
import fs from "fs";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { monitorEventLoopDelay, performance } from "perf_hooks";

const require = createRequire(import.meta.url);
const gfs = require("../../node_modules/graceful-fs");

const DIRS = 800;
const FILES = 25;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "wp-lstat-"));
const dirs = [];
for (let d = 0; d < DIRS; d++) {
	const dir = path.join(root, `d${d % 20}`, `e${d}`);
	fs.mkdirSync(dir, { recursive: true });
	const files = [];
	for (let f = 0; f < FILES; f++) {
		const file = path.join(dir, `file${f}.js`);
		fs.writeFileSync(file, "//\n");
		files.push(file);
	}
	dirs.push(files);
}
const all = dirs.flat();

const allAtOnce = (lstat) => () =>
	new Promise((resolve) => {
		let n = all.length;
		for (const file of all) {
			lstat(file, () => {
				if (--n === 0) resolve();
			});
		}
	});
const inFlight = (limit) => () =>
	new Promise((resolve) => {
		let next = 0;
		let done = 0;
		const start = () => {
			const file = all[next++];
			fs.lstat(file, () => {
				if (++done === all.length) resolve();
				else if (next < all.length) start();
			});
		};
		for (let i = 0; i < limit; i++) start();
	});
const syncPerDir = () =>
	new Promise((resolve) => {
		let i = 0;
		const step = () => {
			for (const file of dirs[i]) fs.lstatSync(file, { throwIfNoEntry: false });
			if (++i === dirs.length) resolve();
			else setImmediate(step);
		};
		step();
	});
const variants = {
	"graceful-fs lstat, all at once (watchpack today)": allAtOnce(gfs.lstat),
	"fs.lstat, all at once": allAtOnce(fs.lstat),
	"fs.lstat, 64 in flight": inFlight(64),
	"fs.lstatSync, per directory, yield between": syncPerDir,
	"fs.lstatSync, all": async () => {
		for (const file of all) fs.lstatSync(file, { throwIfNoEntry: false });
	},
};

const rows = [];
for (const [name, fn] of Object.entries(variants)) {
	const samples = [];
	for (let round = 0; round < 4; round++) {
		const h = monitorEventLoopDelay({ resolution: 1 });
		h.enable();
		const c0 = process.cpuUsage();
		const t0 = performance.now();
		await fn();
		const wall = performance.now() - t0;
		const cpu = process.cpuUsage(c0);
		h.disable();
		// the first round warms caches up
		// a loop that never yields blocks for all of its run, which the
		// monitor cannot sample
		const maxBlock = name.endsWith("all") ? wall : h.max / 1e6;
		if (round > 0)
			samples.push({ wall, cpu: (cpu.user + cpu.system) / 1000, maxBlock });
	}
	const med = (k) => samples.map((s) => s[k]).sort((a, b) => a - b)[1];
	rows.push(
		`| ${name} | ${med("wall").toFixed(0)} | ${med("cpu").toFixed(0)} | ${((med("cpu") * 1000) / all.length).toFixed(1)} | ${med("maxBlock").toFixed(1)} |`,
	);
}
fs.rmSync(root, { recursive: true, force: true });
console.log(
	`### lstat of ${all.length} files on ${process.platform} (Node ${process.version}, ${os.cpus().length} CPUs)\n`,
);
console.log(
	"| variant | wall ms | CPU ms | CPU µs/file | longest event loop block ms |\n|---|---:|---:|---:|---:|",
);
console.log(rows.join("\n"));
