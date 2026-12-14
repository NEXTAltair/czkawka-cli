#!/usr/bin/env node
import { loadConfigFromEnvAndArgs } from "./src/mcp-config";
import { startMcpStdioServer } from "./src/mcp-server";

const cfg = loadConfigFromEnvAndArgs();
startMcpStdioServer(() => cfg);
