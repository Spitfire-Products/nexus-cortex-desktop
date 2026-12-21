#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// `nexus-desktop` (0.10.4): the desktop tool as a stdio MCP server, for any MCP host (Claude Code: `claude mcp add nexus-desktop -- nexus-desktop`).
// Refuses to start unless NEXUS_DESKTOP (or the legacy NEXUS_BROWSER_DESKTOP) is virtual|real — `cortex desktop enable` sets it.
import './stdio-guard.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createDesktopMCP } from './mcp.js';
import { DESKTOP_VERSION } from './desktop.js';
import { runPermissionsCli } from './permissions-cli.js';
import { runGuardsCli } from './guards-cli.js';

// 0.12.2: `nexus-desktop --version` prints the version and exits — it must work without NEXUS_DESKTOP (a version check is not "turning the desktop on")
const argv = process.argv.slice(2);
// 0.15: `nexus-desktop --verbs` also offers the NexusSense verbs (same as NEXUS_DESKTOP_VERBS=1)
if (argv.includes('--verbs')) process.env.NEXUS_DESKTOP_VERBS = '1';
// 0.15: `nexus-desktop --no-preflight` turns off the live check before an addressed verb action (same as NEXUS_DESKTOP_PREFLIGHT=off)
if (argv.includes('--no-preflight')) process.env.NEXUS_DESKTOP_PREFLIGHT = 'off';
if (argv.includes('--version') || argv.includes('-v') || argv.includes('-V')) { process.stdout.write(`nexus-desktop ${DESKTOP_VERSION}\n`, () => process.exit(0)); await new Promise(() => {}); }

// rc2: `nexus-desktop panic | cleanup` — the stop file for every server of this user + exact-identity kill, and the cleanup ledger (no MCP server, no NEXUS_DESKTOP needed)
const guardCode = await runGuardsCli(argv);
if (guardCode !== null) process.exit(guardCode);

// 0.13: `nexus-desktop doctor | status | setup-permissions` — the macOS permission check and the one-time guided setup (no MCP server, no NEXUS_DESKTOP needed)
const permCode = await runPermissionsCli(argv);
if (permCode !== null) process.exit(permCode);

let made: Awaited<ReturnType<typeof createDesktopMCP>>;
try { made = await createDesktopMCP(); }
catch (e) { process.stderr.write(`${(e as Error).message}\n`); process.exit(2); }
const { server, close } = made;
await server.connect(new StdioServerTransport());
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void close().finally(() => process.exit(0)); });
