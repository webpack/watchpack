// Runs one measurement in a fresh process and prints its result as JSON.
// node --expose-gc scenario.mjs <json options>
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { performance } from "perf_hooks";

const require = createRequire(import.meta.url);
const opts = JSON.parse(process.argv[2]);
const { lib, mode, root, poll } = opts;

const gc = () => {
	if (global.gc) {
		global.gc();
		global.gc();
	}
};

/** @returns {Record<string, number>} counts of active handles by type */
const handles = () => {
	const counts = {};
	for (const type of process.getActiveResourcesInfo()) {
		counts[type] = (counts[type] || 0) + 1;
	}
	return counts;
};

const listTree = () => {
	const dirs = [];
	const files = [];
	const walk = (dir) => {
		dirs.push(dir);
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(p);
			else files.push(p);
		}
	};
	walk(root);
	return { dirs, files };
};

/**
 * A watcher behind a common interface.
 * onEvent(kind, file) is called for add/change/remove of a file.
 */
const createAdapter = async (onEvent) => {
	const { dirs, files } =
		mode === "files" ? listTree() : { dirs: [root], files: [] };
	if (lib === "watchpack") {
		const Watchpack = require("../../lib/index.js");
		const w = new Watchpack({
			aggregateTimeout: 50,
			poll: poll || undefined,
		});
		w.on("change", (file) => onEvent("change", file));
		w.on("remove", (file) => onEvent("remove", file));
		const start = Date.now();
		if (mode === "files") w.watch({ files, startTime: start });
		else w.watch({ directories: dirs, startTime: start });
		// watchpack has no ready event: ready once every directory watcher
		// finished its initial scan and no new one appeared meanwhile
		await new Promise((resolve) => {
			let lastSize = -1;
			const check = () => {
				const dws = [...w.watcherManager.directoryWatchers.values()];
				const done = dws.length > 0 && dws.every((dw) => !dw.initialScan);
				if (done && dws.length === lastSize) return resolve();
				lastSize = dws.length;
				setTimeout(check, 1);
			};
			check();
		});
		return { close: () => w.close() };
	}
	const chokidar =
		lib === "chokidar4"
			? require("chokidar4")
			: (await import("chokidar")).default;
	const w = chokidar.watch(mode === "files" ? files : root, {
		ignoreInitial: true,
		usePolling: Boolean(poll),
		interval: poll || undefined,
		binaryInterval: poll || undefined,
	});
	w.on("add", (file) => onEvent("change", file));
	w.on("change", (file) => onEvent("change", file));
	w.on("unlink", (file) => onEvent("remove", file));
	await new Promise((resolve) => w.on("ready", resolve));
	return { close: () => w.close() };
};

const waitFor = (pending, timeout) =>
	new Promise((resolve) => {
		const t0 = performance.now();
		const check = () => {
			if (pending.size === 0) return resolve(performance.now() - t0);
			if (performance.now() - t0 > timeout) return resolve(Number.NaN);
			setTimeout(check, 1);
		};
		check();
	});

const result = { lib, mode, poll: poll || false, platform: process.platform };
/** @type {Set<string>} */
let pending = new Set();
const onEvent = (_kind, file) => {
	pending.delete(path.resolve(file));
};

gc();
const mem0 = process.memoryUsage();
const cpu0 = process.cpuUsage();
const t0 = performance.now();
const adapter = await createAdapter(onEvent);
result.readyMs = performance.now() - t0;
const cpuReady = process.cpuUsage(cpu0);
result.readyCpuMs = (cpuReady.user + cpuReady.system) / 1000;
// let late initial events settle before measuring memory
await new Promise((r) => setTimeout(r, 300));
gc();
const mem1 = process.memoryUsage();
result.heapMB = (mem1.heapUsed - mem0.heapUsed) / 1048576;
result.rssMB = mem1.rss / 1048576;
result.handles = handles();
// fs.watch handles, and fs.watchFile ones when polling
result.osWatchers =
	(result.handles.FSEventWrap || 0) + (result.handles.StatWatcher || 0);

// idle CPU: nothing changes on disk
const idleMs = opts.idleMs || 2000;
const cpuIdle0 = process.cpuUsage();
await new Promise((r) => setTimeout(r, idleMs));
const cpuIdle = process.cpuUsage(cpuIdle0);
result.idleCpuPct = ((cpuIdle.user + cpuIdle.system) / 1000 / idleMs) * 100;

const { files } = listTree();
const timeout = poll ? poll * 20 + 5000 : 10000;

// latency: change one file at a time and wait for its event
const latencies = [];
for (let i = 0; i < (opts.latencyRuns || 15); i++) {
	const file = files[(i * 7919) % files.length];
	pending = new Set([file]);
	// mtime must change; some file systems have 1s or 2s mtime resolution
	const t = performance.now();
	fs.writeFileSync(file, `change ${i} ${Date.now()}`);
	const ms = await waitFor(pending, timeout);
	latencies.push(Number.isNaN(ms) ? ms : performance.now() - t);
	await new Promise((r) => setTimeout(r, 20));
}
latencies.sort((a, b) => a - b);
result.latencyMedianMs = latencies[Math.floor(latencies.length / 2)];
result.latencyP95Ms = latencies[Math.floor(latencies.length * 0.95)];
result.latencyMissed = latencies.filter(Number.isNaN).length;

// burst: modify many existing files at once (new files are not watched in
// files mode), wait until every one was reported
const burstFiles = files.filter(
	(_, i) =>
		i % Math.max(1, Math.floor(files.length / (opts.burst || 500))) === 0,
);
pending = new Set(burstFiles);
const cpuBurst0 = process.cpuUsage();
const tb = performance.now();
for (const file of burstFiles) fs.writeFileSync(file, `burst ${Date.now()}`);
const burstMs = await waitFor(pending, timeout * 3);
const cpuBurst = process.cpuUsage(cpuBurst0);
result.burstFiles = burstFiles.length;
result.burstMs = Number.isNaN(burstMs) ? burstMs : performance.now() - tb;
result.burstMissed = pending.size;
result.burstCpuMs = (cpuBurst.user + cpuBurst.system) / 1000;

const tc = performance.now();
await adapter.close();
result.closeMs = performance.now() - tc;

process.stdout.write(`${JSON.stringify(result)}\n`);
// chokidar polling keeps timers in some versions
process.exit(0);
