import { getStore } from "@netlify/blobs";

// Max logs to keep (older ones get trimmed)
const MAX_LOGS = 5000;
// Max age in milliseconds (24 hours)
const MAX_AGE = 24 * 60 * 60 * 1000;

export default async function handler(request, context) {
  // Handle CORS preflight
  if (request.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      }
    });
  }
  
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  
  try {
    const body = await request.json();
    const store = getStore("debug-logs");
    
    // Get existing logs
    let data;
    try {
      data = await store.get("logs", { type: "json" }) || { logs: [] };
    } catch {
      data = { logs: [] };
    }
    
    // Handle single log or batch
    const incoming = Array.isArray(body) ? body : [body];
    const now = Date.now();
    
    // Add new logs with timestamps
    for (const log of incoming) {
      data.logs.push({
        timestamp: log.timestamp || now,
        level: log.level || "info",
        message: log.message || log.log || String(log),
        source: log.source || "unknown",
        url: log.url || null
      });
    }
    
    // Trim old logs (older than MAX_AGE)
    const cutoff = now - MAX_AGE;
    data.logs = data.logs.filter(log => log.timestamp > cutoff);
    
    // Trim to MAX_LOGS (keep newest)
    if (data.logs.length > MAX_LOGS) {
      data.logs = data.logs.slice(-MAX_LOGS);
    }
    
    // Save
    await store.set("logs", JSON.stringify(data));
    
    return new Response(JSON.stringify({ 
      success: true, 
      stored: incoming.length,
      total: data.logs.length 
    }), {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }
}

export const config = { path: "/logs" };
