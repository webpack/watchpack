"use strict";

// Temporary diagnostic: repeats two start-time scenarios and logs every event.
const fs = require("fs");
const path = require("path");

const base = path.join(__dirname, "fixtures");
const runs = Number(process.env.RUNS) || 100;
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reset = () => {
	fs.rmSync(base, { recursive: true, force: true });
	fs.mkdirSync(base, { recursive: true });
};
const fresh = () => {
	for (const key of Object.keys(require.cache)) {
		if (key.includes(`${path.sep}lib${path.sep}`)) delete require.cache[key];
	}
	return require("../lib");
};
const stat = (p) => {
	try {
		const s = fs.statSync(p);
		return { birthtimeMs: s.birthtimeMs, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs };
	} catch (err) {
		return { error: err.code };
	}
};

const directoriesBeforeStart = async (i) => {
	reset();
	const Watchpack = fresh();
	const dir = path.join(base, "dir");
	const sub = path.join(dir, "sub");
	fs.mkdirSync(dir);
	fs.mkdirSync(sub);
	const created = Date.now();
	await tick(1100);
	const w = new Watchpack({ aggregateTimeout: 100 });
	const events = [];
	w.on("change", (...args) => events.push(["change", Date.now(), ...args]));
	const startTime = Date.now();
	w.watch({ directories: [dir], startTime });
	await tick(1000);
	w.close();
	if (events.length > 0) {
		console.log(
			"FAIL-295",
			JSON.stringify({ i, created, startTime, sub: stat(sub), dir: stat(dir), events }),
		);
		return 1;
	}
	return 0;
};

const removalBeforeStart = async (i) => {
	reset();
	const Watchpack = shared;
	const a = path.join(base, "a");
	fs.writeFileSync(a, "");
	await tick(400);
	const options = {};
	const w2 = new Watchpack(options);
	const w = new Watchpack(options);
	const events = [];
	for (const name of ["change", "remove", "aggregated"]) {
		w.on(name, (...args) =>
			events.push([name, Date.now(), ...args.map((x) => (x instanceof Set ? [...x] : x))]),
		);
	}
	w2.watch([a], []);
	await tick(210);
	const removed = new Promise((resolve) => w2.once("remove", (...args) => resolve(args)));
	const before = stat(a);
	const removedAt = Date.now();
	fs.unlinkSync(a);
	const timeout = tick(5000).then(() => "timeout");
	const seen = await Promise.race([removed, timeout]);
	const seenAt = Date.now();
	await tick(210);
	const startTime = Date.now();
	w.watch([a], [], startTime);
	await tick(1000);
	w.close();
	w2.close();
	if (seen === "timeout" || events.length > 0) {
		console.log(
			"FAIL-removal",
			JSON.stringify({ i, before, removedAt, seen, seenAt, startTime, events }),
		);
		return 1;
	}
	return 0;
};

const shared = require("../lib");

(async () => {
	let failed295 = 0;
	let failedRemoval = 0;
	for (let i = 0; i < runs; i++) {
		if (i % 10 === 0) failed295 += await directoriesBeforeStart(i);
		failedRemoval += await removalBeforeStart(i);
	}
	console.log(
		`SUMMARY polling=${process.env.WATCHPACK_POLLING} runs=${runs} failed295=${failed295} failedRemoval=${failedRemoval}`,
	);
	process.exit(0);
})();
