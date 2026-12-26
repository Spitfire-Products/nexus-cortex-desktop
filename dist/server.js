#!/usr/bin/env node
import {
  runGuardsCli
} from "./chunk-FMNMZVX3.js";
import {
  createDesktopMCP,
  runPermissionsCli
} from "./chunk-NWID2LZC.js";
import "./chunk-55Q3JGHL.js";
import {
  DESKTOP_VERSION
} from "./chunk-W5Q76STO.js";
import "./chunk-EKAEAZ3H.js";
import "./chunk-B5QQ3GKT.js";
import "./chunk-UZLCLGZU.js";
import "./chunk-WTK7KVXL.js";
import "./chunk-45N44FP4.js";
import "./chunk-MUISJ7NA.js";
import "./chunk-HGVXLXW5.js";
import "./chunk-65ZU5E34.js";
import "./chunk-UY2DYNLJ.js";
import "./chunk-S6BBHKYN.js";
import "./chunk-SEFIV3RA.js";
import "./chunk-TK6Q77J4.js";
import "./chunk-Z3QIS36H.js";
import "./chunk-DAFMYE6V.js";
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
if (argv.includes("--verbs")) process.env.NEXUS_DESKTOP_VERBS = "1";
if (argv.includes("--no-preflight")) process.env.NEXUS_DESKTOP_PREFLIGHT = "off";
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
