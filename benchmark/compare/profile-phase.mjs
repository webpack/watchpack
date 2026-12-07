// Profiles phases of watchpack and prints where the time goes:
// startup of a 10k file tree, a burst of 500 changed files, polling idle.
import fs from "fs";
import inspector from "inspector";
import { createRequire } from "module";
import os from "os";
import path from "path";
import { performance } from "perf_hooks";

const require = createRequire(import.meta.url);
// count lstat results by error code, e.g. EBUSY that watchpack retries
const gfs = require("../../node_modules/graceful-fs");
const lstatCodes = new Map();
const { lstat } = gfs;
gfs.lstat = (target, ...rest) => {
	const callback = rest.pop();
	lstat(target, ...rest, (err, stats) => {
		const code = err ? err.code : "ok";
		lstatCodes.set(code, (lstatCodes.get(code) || 0) + 1);
		callback(err, stats);
	});
};
const Watchpack = require("../../lib/index.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wp-prof-"));
const files = [];
for (let d = 0; d < 500; d++) {
	const dir = path.join(root, `a${d % 8}`, `b${d % 64}`, `c${d}`);
	fs.mkdirSync(dir, { recursive: true });
	for (let f = 0; f < 20; f++) {
		const file = path.join(dir, `file${f}.js`);
		fs.writeFileSync(file, "//\n");
		files.push(file);
	}
}

const session = new inspector.Session();
session.connect();
const post = (method, params) =>
	new Promise((resolve, reject) => {
		session.post(method, params, (err, res) =>
			err ? reject(err) : resolve(res),
		);
	});
await post("Profiler.enable");
await post("Profiler.setSamplingInterval", { interval: 100 });

const summarize = (title, profile, ms, cpu) => {
	const byId = new Map(profile.nodes.map((n) => [n.id, n]));
	const parent = new Map();
	for (const n of profile.nodes)
		for (const c of n.children || []) parent.set(c, n.id);
	const self = new Map();
	profile.samples.forEach((id, i) =>
		self.set(id, (self.get(id) || 0) + (profile.timeDeltas[i] || 0)),
	);
	const total = profile.timeDeltas.reduce((a, b) => a + b, 0);
	const label = (cf) =>
		`${cf.functionName || "(anonymous)"}${cf.url ? ` ${cf.url.replace(/^.*\/(lib|node_modules)\//, "$1/")}:${cf.lineNumber + 1}` : ""}`;
	const agg = new Map();
	for (const [id, us] of self) {
		let node = byId.get(id);
		let key = label(node.callFrame);
		// native or node internals: name the watchpack function that called them
		if (
			!/lib\/|node_modules\//.test(key) &&
			!/^\((idle|program|garbage collector)\)$/.test(key)
		) {
			let p = parent.get(id);
			while (p && !/lib\/|node_modules\//.test(label(byId.get(p).callFrame)))
				p = parent.get(p);
			if (p) key = `${key} ← ${label(byId.get(p).callFrame)}`;
		}
		agg.set(key, (agg.get(key) || 0) + us);
	}
	console.log(
		`\n#### ${process.platform}: ${title} — ${ms.toFixed(0)} ms wall, ${cpu.toFixed(0)} ms CPU, ${(total / 1000).toFixed(0)} ms sampled\n`,
	);
	console.log("| self ms | % | function |\n|---:|---:|---|");
	for (const [key, us] of [...agg].sort((a, b) => b[1] - a[1]).slice(0, 18)) {
		console.log(
			`| ${(us / 1000).toFixed(1)} | ${((us / total) * 100).toFixed(1)} | \`${key}\` |`,
		);
	}
};

const phase = async (title, run) => {
	lstatCodes.clear();
	const c0 = process.cpuUsage();
	const t0 = performance.now();
	await post("Profiler.start");
	await run();
	const { profile } = await post("Profiler.stop");
	const c = process.cpuUsage(c0);
	summarize(title, profile, performance.now() - t0, (c.user + c.system) / 1000);
	console.log(
		`\nlstat results (WATCHPACK_RETRIES=${process.env.WATCHPACK_RETRIES || "default"}): ${JSON.stringify(Object.fromEntries(lstatCodes))}`,
	);
	lstatCodes.clear();
};

const ready = (w) =>
	new Promise((resolve) => {
		let last = -1;
		const check = () => {
			const dws = [...w.watcherManager.directoryWatchers.values()];
			if (
				dws.length &&
				dws.every((dw) => !dw.initialScan) &&
				dws.length === last
			)
				return resolve();
			last = dws.length;
			setTimeout(check, 1);
		};
		check();
	});

for (const poll of [undefined, 200]) {
	const w = new Watchpack({ aggregateTimeout: 50, poll });
	const pending = new Set();
	w.on("change", (file) => pending.delete(file));
	const name = poll ? `poll ${poll}` : "native";
	await phase(`${name} startup (10000 files)`, async () => {
		w.watch({ directories: [root], startTime: Date.now() });
		await ready(w);
	});
	await new Promise((r) => setTimeout(r, 500));
	if (poll) {
		await phase(
			`${name} idle (3 s)`,
			() => new Promise((r) => setTimeout(r, 3000)),
		);
	}
	await phase(`${name} burst (500 changed files)`, async () => {
		const burst = files.filter((_, i) => i % 20 === 0);
		for (const file of burst) pending.add(file);
		for (const file of burst) fs.writeFileSync(file, `x ${Date.now()}`);
		const t0 = performance.now();
		while (pending.size && performance.now() - t0 < 20000)
			await new Promise((r) => setTimeout(r, 1));
		if (pending.size) console.log(`missed ${pending.size}`);
	});
	w.close();
	await new Promise((r) => setTimeout(r, 300));
}
fs.rmSync(root, { recursive: true, force: true });
process.exit(0);
