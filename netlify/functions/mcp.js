import { getStore } from "@netlify/blobs";

// MCP Protocol constants
const JSONRPC_VERSION = "2.0";
const MCP_VERSION = "2024-11-05";

// Tool definitions
const TOOLS = [
  {
    name: "get_logs",
    description: "Get browser extension debug logs. Returns recent logs with timestamps.",
    inputSchema: {
      type: "object",
      properties: {
        extension: {
          type: "string",
          description: "Filter by extension name (e.g., 'AgentScraper'). Leave empty for all."
        },
        minutes: {
          type: "number",
          description: "Get logs from the last N minutes. Default: 30"
        },
        level: {
          type: "string",
          enum: ["all", "error", "warn", "info"],
          description: "Filter by log level. Default: all"
        }
      }
    }
  },
  {
    name: "clear_logs",
    description: "Clear all stored debug logs",
    inputSchema: {
      type: "object",
      properties: {}
    }
  }
];

// Get logs from blob storage
async function getLogs(params = {}) {
  const store = getStore("debug-logs");
  const { extension, minutes = 30, level = "all" } = params;
  
  try {
    const data = await store.get("logs", { type: "json" });
    if (!data || !data.logs) {
      return { logs: [], message: "No logs found" };
    }
    
    const cutoff = Date.now() - (minutes * 60 * 1000);
    let logs = data.logs.filter(log => log.timestamp > cutoff);
    
    if (extension) {
      logs = logs.filter(log => 
        log.message.toLowerCase().includes(`[${extension.toLowerCase()}]`)
      );
    }
    
    if (level !== "all") {
      logs = logs.filter(log => log.level === level);
    }
    
    // Sort newest first
    logs.sort((a, b) => b.timestamp - a.timestamp);
    
    return {
      logs: logs.slice(0, 1000), // Limit to 1000 most recent
      total: logs.length,
      query: { extension, minutes, level }
    };
  } catch (e) {
    return { logs: [], error: e.message };
  }
}

// Clear all logs
async function clearLogs() {
  const store = getStore("debug-logs");
  await store.set("logs", JSON.stringify({ logs: [], clearedAt: Date.now() }));
  return { success: true, message: "Logs cleared" };
}

// Handle tool calls
async function handleToolCall(name, args) {
  switch (name) {
    case "get_logs":
      return await getLogs(args);
    case "clear_logs":
      return await clearLogs();
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Create JSON-RPC response
function jsonrpcResponse(id, result) {
  return { jsonrpc: JSONRPC_VERSION, id, result };
}

function jsonrpcError(id, code, message) {
  return { jsonrpc: JSONRPC_VERSION, id, error: { code, message } };
}

// Process MCP message
async function processMessage(message) {
  const { id, method, params } = message;
  
  switch (method) {
    case "initialize":
      return jsonrpcResponse(id, {
        protocolVersion: MCP_VERSION,
        serverInfo: { name: "browser-debug-mcp", version: "1.0.0" },
        capabilities: { tools: {} }
      });
      
    case "notifications/initialized":
      return null; // No response needed
      
    case "tools/list":
      return jsonrpcResponse(id, { tools: TOOLS });
      
    case "tools/call":
      try {
        const result = await handleToolCall(params.name, params.arguments || {});
        return jsonrpcResponse(id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
        });
      } catch (e) {
        return jsonrpcError(id, -32000, e.message);
      }
      
    case "ping":
      return jsonrpcResponse(id, {});
      
    default:
      return jsonrpcError(id, -32601, `Method not found: ${method}`);
  }
}

// Main handler
export default async function handler(request, context) {
  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      }
    });
  }
  
  const url = new URL(request.url);
  
  // SSE endpoint for MCP
  if (request.method === "GET") {
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const encoder = new TextEncoder();
    
    const sendEvent = async (event, data) => {
      await writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    };
    
    // Send endpoint info
    const sessionId = crypto.randomUUID();
    const baseUrl = `${url.protocol}//${url.host}`;
    
    sendEvent("endpoint", `${baseUrl}/mcp?session=${sessionId}`);
    
    // Keep connection alive
    const keepAlive = setInterval(async () => {
      try {
        await writer.write(encoder.encode(": keepalive\n\n"));
      } catch {
        clearInterval(keepAlive);
      }
    }, 15000);
    
    // Handle connection close
    request.signal.addEventListener("abort", () => {
      clearInterval(keepAlive);
      writer.close().catch(() => {});
    });
    
    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
  
  // POST for JSON-RPC messages
  if (request.method === "POST") {
    try {
      const message = await request.json();
      const response = await processMessage(message);
      
      if (response === null) {
        return new Response(null, { status: 204 });
      }
      
      return new Response(JSON.stringify(response), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    } catch (e) {
      return new Response(JSON.stringify(jsonrpcError(null, -32700, "Parse error")), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }
  }
  
  return new Response("Method not allowed", { status: 405 });
}

export const config = { path: "/mcp" };
