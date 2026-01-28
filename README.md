# Browser Debug MCP

An MCP server for receiving and querying browser extension debug logs remotely via Claude.

## Setup

1. Deploy to Netlify (connect this repo)
2. Add the MCP connector in Claude: `https://browser-debug-mcp.netlify.app/mcp`
3. Add the logging code to your Chrome extension (see below)

## Adding to Chrome Extensions

Add this to your extension's content script or background script:

```javascript
// Debug logging - sends logs to MCP server for remote debugging
(function() {
  const LOG_ENDPOINT = 'https://browser-debug-mcp.netlify.app/logs';
  const EXTENSION_NAME = 'YourExtensionName'; // Change this
  const LOG_PREFIX = `[${EXTENSION_NAME}]`;
  
  const logBuffer = [];
  let flushTimeout = null;
  
  function sendLogs() {
    if (logBuffer.length === 0) return;
    const toSend = logBuffer.splice(0, logBuffer.length);
    fetch(LOG_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(toSend)
    }).catch(() => {}); // Silent fail
  }
  
  function queueLog(level, args) {
    const message = args.map(a => 
      typeof a === 'object' ? JSON.stringify(a) : String(a)
    ).join(' ');
    
    if (!message.includes(LOG_PREFIX)) return;
    
    logBuffer.push({
      timestamp: Date.now(),
      level,
      message,
      source: EXTENSION_NAME,
      url: window.location?.href
    });
    
    // Batch sends every 2 seconds
    if (!flushTimeout) {
      flushTimeout = setTimeout(() => {
        flushTimeout = null;
        sendLogs();
      }, 2000);
    }
  }
  
  // Intercept console methods
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  
  console.log = (...args) => { origLog(...args); queueLog('info', args); };
  console.warn = (...args) => { origWarn(...args); queueLog('warn', args); };
  console.error = (...args) => { origError(...args); queueLog('error', args); };
  
  // Flush on page unload
  window.addEventListener('beforeunload', sendLogs);
})();
```

## MCP Tools

Once connected, Claude can use these tools:

### get_logs
Get recent debug logs with optional filters.

```
get_logs(extension="AgentScraper", minutes=10, level="error")
```

Parameters:
- `extension`: Filter by extension name (optional)
- `minutes`: Get logs from last N minutes (default: 30)
- `level`: Filter by level - "all", "error", "warn", "info" (default: all)

### clear_logs
Clear all stored logs.

## How it Works

```
┌─────────────────┐     POST /logs     ┌─────────────────────┐      MCP         ┌─────────┐
│ Chrome Extension│ ─────────────────▶ │ Netlify MCP Server  │ ◀─────────────── │ Claude  │
│                 │                    │ (Netlify Blobs)     │                  │         │
└─────────────────┘                    └─────────────────────┘                  └─────────┘
```

- Extension sends prefixed console logs to `/logs` endpoint
- Logs stored in Netlify Blobs with 30-minute TTL
- Claude queries logs via MCP tools
- Max 1000 logs retained, auto-cleanup of old entries
