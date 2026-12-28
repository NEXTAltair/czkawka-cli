import readline from "node:readline";
import { pluginId, pluginVersion } from "./plugin-meta";
import { toToolResult } from "./runtime";
import { TOOL_DEFINITIONS, executeTool, hasTool } from "./tool-registry";
import type { AnyObj, CzkawkaPluginConfig } from "./types";

const DEFAULT_PROTOCOL_VERSION = "2024-11-05";

export type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: AnyObj;
};

export type JsonRpcResponse = {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
};

function okResponse(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function errResponse(id: string | number | null, code: number, message: string, data?: unknown): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export async function handleMcpMessage(
  msg: JsonRpcRequest,
  getCfg: () => CzkawkaPluginConfig,
): Promise<JsonRpcResponse | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return errResponse(null, -32600, "Invalid Request");
  }

  const isNotification = msg.id === undefined;
  const id = msg.id ?? null;
  const method = typeof msg.method === "string" ? msg.method : "";

  if (!method) {
    return isNotification ? null : errResponse(id, -32600, "Invalid Request: missing method");
  }

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    const requestedVersion =
      typeof msg.params?.protocolVersion === "string" && msg.params.protocolVersion.trim()
        ? msg.params.protocolVersion.trim()
        : DEFAULT_PROTOCOL_VERSION;
    return okResponse(id, {
      protocolVersion: requestedVersion,
      capabilities: {
        tools: {
          listChanged: false,
        },
      },
      serverInfo: {
        name: pluginId,
        version: pluginVersion,
      },
    });
  }

  if (method === "ping") {
    return isNotification ? null : okResponse(id, {});
  }

  if (method === "tools/list") {
    return okResponse(id, {
      tools: TOOL_DEFINITIONS.map((def) => ({
        name: def.name,
        description: def.description,
        inputSchema: def.parameters,
      })),
    });
  }

  if (method === "tools/call") {
    const params = msg.params;
    const toolName = typeof params?.name === "string" ? params.name : "";
    if (!toolName || !hasTool(toolName)) {
      return errResponse(id, -32602, `Unknown tool: ${toolName || "(empty)"}`);
    }
    const rawArgs = params?.arguments;
    if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
      return errResponse(id, -32602, "Invalid params: arguments must be an object");
    }
    try {
      const payload = await executeTool(toolName, getCfg(), (rawArgs as AnyObj) ?? {});
      return okResponse(id, {
        ...toToolResult(payload),
        isError: payload.ok === false,
      });
    } catch (e: any) {
      return okResponse(id, {
        ...toToolResult({
          ok: false,
          tool: toolName,
          error: String(e?.message || e),
        }),
        isError: true,
      });
    }
  }

  if (isNotification) {
    return null;
  }

  return errResponse(id, -32601, `Method not found: ${method}`);
}

export function startMcpStdioServer(getCfg: () => CzkawkaPluginConfig) {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  const writeResponse = (res: JsonRpcResponse) => {
    process.stdout.write(`${JSON.stringify(res)}\n`);
  };

  let chain = Promise.resolve();

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain.then(async () => {
      let parsed: JsonRpcRequest;
      try {
        parsed = JSON.parse(trimmed) as JsonRpcRequest;
      } catch (e: any) {
        writeResponse(errResponse(null, -32700, `Parse error: ${String(e?.message || e)}`));
        return;
      }
      const res = await handleMcpMessage(parsed, getCfg);
      if (res) writeResponse(res);
    });
  });

  rl.on("close", () => {
    void chain.finally(() => {
      process.exit(0);
    });
  });
}
