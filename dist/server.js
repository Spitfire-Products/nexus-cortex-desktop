#!/usr/bin/env node
import {
  runGuardsCli
} from "./chunk-2KPAD4TB.js";
import {
  createDesktopMCP,
  runPermissionsCli
} from "./chunk-D3LOSLSY.js";
import {
  DESKTOP_VERSION
} from "./chunk-2KJXHEWW.js";
import "./chunk-45N44FP4.js";
import "./chunk-CPRI7VOQ.js";
import "./chunk-FLF4ONSE.js";
import "./chunk-6E2EHLG5.js";
import "./chunk-23Q37KDF.js";
import "./chunk-QWO5KP3L.js";
import "./chunk-7VHLKR6G.js";
import "./chunk-P5DNUXZQ.js";
import "./chunk-BQPZAF37.js";
import "./chunk-Y6MQZVKC.js";
import "./chunk-QX2ZTZWU.js";

// src/stdio-guard.ts
var toErr = (...a) => {
  process.stderr.write(a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\n");
};
console.log = toErr;
console.info = toErr;
console.warn = toErr;
console.debug = toErr;

// src/server.ts
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
var argv = process.argv.slice(2);
if (argv.includes("--version") || argv.includes("-v") || argv.includes("-V")) {
  process.stdout.write(`nexus-desktop ${DESKTOP_VERSION}
`, () => process.exit(0));
  await new Promise(() => {
  });
}
var guardCode = await runGuardsCli(argv);
if (guardCode !== null) process.exit(guardCode);
var permCode = await runPermissionsCli(argv);
if (permCode !== null) process.exit(permCode);
var made;
try {
  made = await createDesktopMCP();
} catch (e) {
  process.stderr.write(`${e.message}
`);
  process.exit(2);
}
var { server, close } = made;
await server.connect(new StdioServerTransport());
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => {
  void close().finally(() => process.exit(0));
});
//# sourceMappingURL=server.js.map
