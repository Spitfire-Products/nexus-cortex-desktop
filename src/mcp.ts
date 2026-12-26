// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// createDesktopMCP (0.9.0): the `desktop` tool on its OWN MCP server, so a harness can offer host-computer control without the browser package
// (nexus-cortex registry entry "nexus-desktop", connected in-process). Off unless NEXUS_DESKTOP (or legacy NEXUS_BROWSER_DESKTOP) = virtual|real.
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerDesktopTool } from './desktop.js';
import { registerVerbTools, verbsEnabled } from './verbs.js';

export interface DesktopMCPOptions {
  /** One persistent home per machine: the failsafe stop file, audit log, macros, app profiles live here. Default ~/.nexus-cortex/browser
   *  (unchanged from the browser-package era so an existing stop file / audit history keeps working). */
  home?: string;
  /** Also offer the NexusSense verbs (workspace, scan, grab, click, type, ... see verbs.ts) as tools next to `desktop`. Default: NEXUS_DESKTOP_VERBS=1|true|on, else off: a current user sees no change. */
  verbs?: boolean;
  /** The live check before an addressed verb action: the window of the scan is still there, in the same place, and on top at the click point (see "State-bound actions" in the README). Default ON;
   *  NEXUS_DESKTOP_PREFLIGHT=off turns it off; this option wins over the variable. The `state_id` comparison in the verb layer is not affected. */
  preflight?: boolean;
}

export async function createDesktopMCP(opts: DesktopMCPOptions = {}) {
  const home = opts.home ?? process.env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');
  const server = new McpServer({ name: 'nexus-desktop', version: '0.16.5' });
  const desktop = registerDesktopTool(server, home, typeof opts.preflight === 'boolean' ? { preflight: opts.preflight } : {});
  if (!desktop) throw new Error('nexus-desktop: NEXUS_DESKTOP is not set to virtual|real — run `cortex desktop enable`');
  const verbs = (opts.verbs ?? verbsEnabled()) ? registerVerbTools(server, desktop as any, home) : undefined;
  return { server, desktop, verbs, async close() { try { await (desktop as any).close?.(); } catch { /* best effort */ } } };
}
