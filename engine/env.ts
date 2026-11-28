// Loads .env into process.env. This module is imported first by mlseo.config.ts, so the
// values are present before the config reads them, in every entry point: the command
// line, the Astro build and the MCP server. Real environment variables win over the file.

import { existsSync } from "node:fs";
import { join } from "node:path";

const file = join(process.cwd(), ".env");
if (existsSync(file)) process.loadEnvFile(file);
