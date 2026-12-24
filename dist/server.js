#!/usr/bin/env node
import {
  runGuardsCli
} from "./chunk-QPDA7QZN.js";
import {
  createDesktopMCP,
  runPermissionsCli
} from "./chunk-ZJJO5X2M.js";
import "./chunk-5ZCADZCC.js";
import {
  DESKTOP_VERSION
} from "./chunk-SVVFIZZD.js";
import "./chunk-K2PCBSLB.js";
import "./chunk-PWQAHFZV.js";
import "./chunk-XPWPNKAU.js";
import "./chunk-IMYRA4VV.js";
import "./chunk-45N44FP4.js";
import "./chunk-MUISJ7NA.js";
import "./chunk-HGVXLXW5.js";
import "./chunk-CYQRJW6J.js";
import "./chunk-PCZXY744.js";
import "./chunk-VMFQSZQF.js";
import "./chunk-LWX3WYAI.js";
import "./chunk-BQPZAF37.js";
import "./chunk-OEKL233X.js";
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
