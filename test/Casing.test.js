"use strict";

const assert = require("assert");
const path = require("path");
const Watchpack = require("../lib");
const TestHelper = require("./helpers/TestHelper");
const {
	afterEach,
	beforeEach,
	describe,
	it,
	setDefaultTimeout,
} = require("./helpers/runner");

const fixtures = path.join(__dirname, "fixtures");
const testHelper = new TestHelper(fixtures);

let fsIsCaseInsensitive;
try {
	fsIsCaseInsensitive = require("fs").existsSync(
		path.join(__dirname, "..", "PACKAGE.JSON"),
	);
} catch (_err) {
	fsIsCaseInsensitive = false;
}

setDefaultTimeout(10000);

if (fsIsCaseInsensitive) {
	describe("casing", () => {
		beforeEach((done) => {
			testHelper.before(done);
		});

		afterEach((done) => {
			testHelper.after(done);
		});

		it("should watch a file with the wrong casing", (done) => {
			const w = new Watchpack({
				aggregateTimeout: 1000,
			});
			let changeEvents = 0;
			w.on("change", (file) => {
				assert.strictEqual(file, path.join(fixtures, "a"));
				changeEvents++;
			});
			w.on("aggregated", (changes) => {
				assert.deepStrictEqual([...changes], [path.join(fixtures, "a")]);
				assert.ok(changeEvents > 0);
				w.close();
				done();
			});
			w.watch([path.join(fixtures, "a")], []);
			testHelper.tick(() => {
				testHelper.file("A");
			});
		});

		it("should mark as missing on changing filename casing (dir watch)", (done) => {
			const w = new Watchpack({
				aggregateTimeout: 1000,
			});
			const dir = "case-rename";
			const testFile = path.join(dir, "hello.txt");
			const testFileRename = path.join(dir, "hEllO.txt");
			testHelper.dir(dir);
			testHelper.file(testFile);

			w.on("aggregated", (changes, _removals) => {
				const files = w.getTimeInfoEntries();
				w.close();

				assert.ok(changes.has(path.join(fixtures, dir)));

				for (const file of files.keys()) {
					if (file.endsWith("hello.txt")) {
						assert.strictEqual(true, false);
						return done(new Error("Renamed file was still in timeInfoEntries"));
					}
				}
				return done();
			});

			testHelper.tick(() => {
				w.watch([], [path.join(fixtures, "case-rename")]);

				testHelper.tick(() => {
					testHelper.rename(testFile, testFileRename);
				});
			});
		});

		it("should mark as missing on changing filename casing (file watch)", (done) => {
			const w = new Watchpack({
				aggregateTimeout: 1000,
			});
			const dir = "case-rename";
			const testFile = path.join(dir, "hello.txt");
			const testFileRename = path.join(dir, "hEllO.txt");
			testHelper.dir(dir);
			testHelper.file(testFile);

			w.on("aggregated", (changes, removals) => {
				const files = w.getTimeInfoEntries();
				w.close();

				assert.ok(changes.has(path.join(fixtures, testFileRename)));
				assert.ok(!removals.has(path.join(fixtures, testFileRename)));

				// the old casing still names the renamed file
				assert.strictEqual(
					files.get(path.join(fixtures, testFile)),
					files.get(path.join(fixtures, testFileRename)),
				);
				return done();
			});

			testHelper.tick(() => {
				w.watch({
					files: [path.join(fixtures, testFile)],
					missing: [path.join(fixtures, testFileRename)],
				});

				testHelper.tick(() => {
					testHelper.rename(testFile, testFileRename);
				});
			});
		});

		it("should give a file watched with the wrong casing the time info of the file (#228)", (done) => {
			testHelper.file("a");
			testHelper.tick(1000, () => {
				const w = new Watchpack({
					aggregateTimeout: 100,
				});
				const wrongCase = path.join(fixtures, "A");
				w.watch({ files: [wrongCase] });
				testHelper.tick(500, () => {
					const before = w.getTimeInfoEntries().get(wrongCase);
					assert.ok(before);
					w.on("aggregated", () => {
						const files = w.getTimeInfoEntries();
						w.close();
						const after = files.get(wrongCase);
						assert.strictEqual(after, files.get(path.join(fixtures, "a")));
						assert.notDeepStrictEqual(after, before);
						done();
					});
					testHelper.file("a");
				});
			});
		});
	});
} else {
	describe("casing (case-sensitive file system)", () => {
		beforeEach((done) => {
			testHelper.before(done);
		});

		afterEach((done) => {
			testHelper.after(done);
		});

		it("should report a path with other casing as missing on a case-sensitive file system", (done) => {
			testHelper.file("a");
			testHelper.tick(() => {
				const w = new Watchpack({
					aggregateTimeout: 100,
				});
				const wrongCase = path.join(fixtures, "A");
				w.watch({ files: [wrongCase] });
				testHelper.tick(500, () => {
					const files = w.getTimeInfoEntries();
					w.close();
					assert.strictEqual(files.get(wrongCase), null);
					assert.ok(files.get(path.join(fixtures, "a")));
					done();
				});
			});
		});
	});
}
