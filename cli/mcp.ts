#!/usr/bin/env node
// Starts the read-only MCP server on standard input and output.
// Register it with your assistant using the command: npx tsx cli/mcp.ts

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Fetch } from "../engine/adapters/searchConsole";
import { createServer } from "../engine/mcp";
import { loadSite } from "../engine/site";

// The data is read again on every call, so edits to the data folder are seen at once.
const server = createServer(() => loadSite({ fresh: true }), fetch as unknown as Fetch);
await server.connect(new StdioServerTransport());
