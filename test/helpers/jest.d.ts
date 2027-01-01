// Jest defines `jest` in the scope of the modules it loads; `node:test` does not
declare var jest: import("./runner").JestObject | undefined;
