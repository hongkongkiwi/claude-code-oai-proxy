import { Hono } from "hono";
import { AccountManager } from "./src/account_manager.ts";
import { getVersionInfo, VERSION } from "./version.ts";

const app = new Hono();

// Load configuration
async function loadConfig() {
  try {
    const configText = await Deno.readTextFile("./config.json");
    const config = JSON.parse(configText);
    
    // Replace environment variables in config
    const processConfig = (obj: any): any => {
      if (typeof obj === "string" && obj.startsWith("${") && obj.endsWith("}")) {
        const envVar = obj.slice(2, -1);
        return Deno.env.get(envVar) || "";
      }
      if (typeof obj === "object" && obj !== null) {
        for (const key in obj) {
          obj[key] = processConfig(obj[key]);
        }
      }
      return obj;
    };
    
    return processConfig(config);
  } catch {
    // Minimal fallback config
    return {
      port: parseInt(Deno.env.get("PORT") || "8000"),
      accounts: [{
        name: "primary",
        access_token: Deno.env.get("CLAUDE_ACCESS_TOKEN") || "",
        refresh_token: Deno.env.get("CLAUDE_REFRESH_TOKEN") || "",
        priority: 1,
        enabled: true,
      }],
      api_keys: (Deno.env.get("API_KEYS") || "sk-ant-proxy-test").split(",").filter(Boolean),
      anthropic: {
        base_url: "https://api.anthropic.com",
        oauth_endpoint: "https://api.claude.ai/oauth",
      },
    };
  }
}

const config = await loadConfig();
const kv = await Deno.openKv();
const accountManager = new AccountManager(config.accounts, kv, config);

// Load persisted rate limits
await accountManager.loadRateLimitsFromStorage();

// Minimal CORS
app.use("*", async (c, next) => {
  await next();
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  c.header("Access-Control-Allow-Headers", "*");
});

// Fast auth check - build a Set for O(1) lookup
const validApiKeys = new Set(config.api_keys);

// Auth middleware - optimized for speed
app.use("/v1/*", async (c, next) => {
  const authHeader = c.req.header("x-api-key") || c.req.header("authorization");
  
  if (!authHeader) {
    return c.json({
      error: {
        type: "authentication_error",
        message: "Missing API key",
      },
    }, 401);
  }
  
  const apiKey = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  
  if (!validApiKeys.has(apiKey)) {
    return c.json({
      error: {
        type: "authentication_error",
        message: "Invalid API key",
      },
    }, 401);
  }
  
  await next();
});

// Ultra-fast proxy handler - minimal processing
async function proxyRequest(c: any, endpoint: string, method: string = "POST") {
  // Get account ASAP
  let account = await accountManager.getActiveAccount();
  
  if (!account) {
    const nextAvailable = accountManager.getNextAvailableTime();
    return c.json({
      error: {
        type: "rate_limit_error",
        message: nextAvailable 
          ? `All accounts rate limited. Next available in ${nextAvailable.seconds} seconds`
          : "No available accounts",
      },
    }, 429, nextAvailable ? { "Retry-After": nextAvailable.seconds.toString() } : {});
  }
  
  // Build request in parallel with getting body
  const [body, requestHeaders] = await Promise.all([
    // Get body
    method !== "GET" && method !== "DELETE" && method !== "HEAD" 
      ? c.req.raw.body 
      : null,
    // Build headers
    (() => {
      const headers = new Headers();
      headers.set("Authorization", `Bearer ${account.access_token}`);
      
      // Copy essential headers directly
      const reqHeaders = c.req.raw.headers;
      const passThroughHeaders = [
        "content-type",
        "anthropic-version", 
        "anthropic-beta",
        "anthropic-dangerous-direct-browser-access",
        "x-request-id",
      ];
      
      for (const header of passThroughHeaders) {
        const value = reqHeaders.get(header);
        if (value) headers.set(header, value);
      }
      
      // Default anthropic-version if missing
      if (!headers.has("anthropic-version")) {
        headers.set("anthropic-version", "2023-06-01");
      }
      
      return headers;
    })(),
  ]);
  
  try {
    // Make request immediately
    const response = await fetch(`${config.anthropic.base_url}${endpoint}`, {
      method,
      headers: requestHeaders,
      body,
      // No timeout - let Claude handle that
    });
    
    // Handle rate limiting
    if (response.status === 429) {
      const retryAfter = response.headers.get("retry-after");
      accountManager.markRateLimited(account.name, retryAfter || undefined);
      
      // Try next account immediately
      const nextAccount = await accountManager.rotateToNext(account);
      if (nextAccount) {
        // Retry with new account - update auth header
        requestHeaders.set("Authorization", `Bearer ${nextAccount.access_token}`);
        
        // Clone body for retry
        const retryBody = body ? await c.req.raw.clone().body : null;
        
        const retryResponse = await fetch(`${config.anthropic.base_url}${endpoint}`, {
          method,
          headers: requestHeaders,
          body: retryBody,
        });
        
        // Pass through response directly
        return new Response(retryResponse.body, {
          status: retryResponse.status,
          headers: retryResponse.headers,
        });
      }
      
      // All accounts rate limited - pass through original 429
      return new Response(response.body, {
        status: 429,
        headers: response.headers,
      });
    }
    
    // Pass through response directly - no processing
    return new Response(response.body, {
      status: response.status,
      headers: response.headers,
    });
    
  } catch (error) {
    // Network error - try failover once
    const nextAccount = await accountManager.rotateToNext(account);
    if (nextAccount) {
      try {
        requestHeaders.set("Authorization", `Bearer ${nextAccount.access_token}`);
        const retryBody = body ? await c.req.raw.clone().body : null;
        
        const response = await fetch(`${config.anthropic.base_url}${endpoint}`, {
          method,
          headers: requestHeaders,
          body: retryBody,
        });
        
        return new Response(response.body, {
          status: response.status,
          headers: response.headers,
        });
      } catch {
        // Failover also failed
      }
    }
    
    // Return error
    return c.json({
      error: {
        type: "api_error",
        message: error instanceof Error ? error.message : "Request failed",
      },
    }, 500);
  }
}

// API endpoints - direct mapping
app.post("/v1/messages", (c) => proxyRequest(c, "/v1/messages"));
app.post("/v1/complete", (c) => proxyRequest(c, "/v1/complete"));
app.post("/v1/messages/count_tokens", (c) => proxyRequest(c, "/v1/messages/count_tokens"));
app.post("/v1/messages/batches", (c) => proxyRequest(c, "/v1/messages/batches"));
app.get("/v1/messages/batches", (c) => proxyRequest(c, "/v1/messages/batches", "GET"));
app.get("/v1/messages/batches/:id", (c) => proxyRequest(c, `/v1/messages/batches/${c.req.param("id")}`, "GET"));
app.post("/v1/messages/batches/:id/cancel", (c) => proxyRequest(c, `/v1/messages/batches/${c.req.param("id")}/cancel`));
app.get("/v1/messages/batches/:id/results", (c) => proxyRequest(c, `/v1/messages/batches/${c.req.param("id")}/results`, "GET"));
app.get("/v1/models", (c) => proxyRequest(c, "/v1/models", "GET"));
app.get("/v1/models/:id", (c) => proxyRequest(c, `/v1/models/${c.req.param("id")}`, "GET"));
app.post("/v1/files", (c) => proxyRequest(c, "/v1/files"));
app.get("/v1/files", (c) => proxyRequest(c, "/v1/files", "GET"));
app.get("/v1/files/:id", (c) => proxyRequest(c, `/v1/files/${c.req.param("id")}`, "GET"));
app.delete("/v1/files/:id", (c) => proxyRequest(c, `/v1/files/${c.req.param("id")}`, "DELETE"));
app.get("/v1/files/:id/content", (c) => proxyRequest(c, `/v1/files/${c.req.param("id")}/content`, "GET"));
app.get("/v1/organizations", (c) => proxyRequest(c, "/v1/organizations", "GET"));
app.get("/v1/organizations/:id", (c) => proxyRequest(c, `/v1/organizations/${c.req.param("id")}`, "GET"));
app.get("/v1/organizations/:id/users", (c) => proxyRequest(c, `/v1/organizations/${c.req.param("id")}/users`, "GET"));
app.get("/v1/organizations/:id/invites", (c) => proxyRequest(c, `/v1/organizations/${c.req.param("id")}/invites`, "GET"));
app.post("/v1/organizations/:id/invites", (c) => proxyRequest(c, `/v1/organizations/${c.req.param("id")}/invites`));
app.get("/v1/workspaces", (c) => proxyRequest(c, "/v1/workspaces", "GET"));
app.post("/v1/workspaces", (c) => proxyRequest(c, "/v1/workspaces"));
app.get("/v1/workspaces/:id", (c) => proxyRequest(c, `/v1/workspaces/${c.req.param("id")}`, "GET"));
app.patch("/v1/workspaces/:id", (c) => proxyRequest(c, `/v1/workspaces/${c.req.param("id")}`, "PATCH"));
app.delete("/v1/workspaces/:id", (c) => proxyRequest(c, `/v1/workspaces/${c.req.param("id")}`, "DELETE"));
app.post("/v1/chat/completions", (c) => proxyRequest(c, "/v1/chat/completions"));

// Simple status endpoints
app.get("/health", (c) => {
  const statuses = accountManager.getAccountStatus();
  const available = statuses.filter(s => !s.blocked).length;
  return c.json({
    status: available > 0 ? "healthy" : "degraded",
    available_accounts: available,
    total_accounts: statuses.length,
  });
});

app.get("/status", (c) => {
  const authHeader = c.req.header("x-api-key") || c.req.header("authorization");
  const apiKey = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  
  if (!apiKey || !validApiKeys.has(apiKey)) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  
  return c.json({
    accounts: accountManager.getAccountStatus(),
    next_available: accountManager.getNextAvailableTime(),
  });
});

app.get("/version", (c) => {
  return c.json(getVersionInfo());
});

// Minimal dashboard
app.get("/", (c) => {
  const statuses = accountManager.getAccountStatus();
  const versionInfo = getVersionInfo();
  
  const html = `<!DOCTYPE html>
<html>
<head>
  <title>Claude OAuth Proxy v${versionInfo.version}</title>
  <meta http-equiv="refresh" content="30">
  <style>
    body { font-family: system-ui; max-width: 1200px; margin: 40px auto; padding: 0 20px; }
    h1 { color: #333; }
    .version-info { background: #f8f9fa; padding: 15px; border-radius: 8px; margin: 20px 0; font-size: 14px; }
    .version-info .version { font-size: 18px; font-weight: bold; color: #007bff; }
    .accounts { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 20px; margin: 30px 0; }
    .account { padding: 20px; border-radius: 8px; border: 2px solid #e0e0e0; }
    .account.active { background: #e8f5e9; border-color: #4caf50; }
    .account.limited { background: #ffebee; border-color: #f44336; }
    .name { font-weight: bold; font-size: 18px; margin-bottom: 10px; }
    .status { font-size: 14px; color: #666; }
    .countdown { margin-top: 10px; padding: 10px; background: #fff3cd; border-radius: 4px; }
    pre { background: #f5f5f5; padding: 15px; border-radius: 4px; overflow-x: auto; }
  </style>
</head>
<body>
  <h1>Claude OAuth Proxy</h1>
  
  <div class="version-info">
    <div class="version">Version ${versionInfo.version}</div>
    <div>Build: ${versionInfo.gitSha} (${versionInfo.buildEnv}) • ${versionInfo.buildDate}</div>
    <div>Platform: Deno ${versionInfo.deno} on ${versionInfo.platform}/${versionInfo.arch}</div>
  </div>
  
  <div class="accounts">
    ${statuses.map(s => `
      <div class="account ${s.blocked ? 'limited' : 'active'}">
        <div class="name">${s.name}</div>
        <div class="status">Priority: ${s.priority}</div>
        <div class="status">Status: ${s.blocked ? '⚠️ Rate Limited' : '✅ Available'}</div>
        ${s.blocked && s.remainingSeconds ? `
          <div class="countdown">
            Resets in: ${s.remainingSeconds} seconds<br>
            ${s.retryAfterHeader ? `Retry-After: ${s.retryAfterHeader}` : 'No Retry-After header'}
          </div>
        ` : ''}
      </div>
    `).join('')}
  </div>
  
  <h2>Usage</h2>
  <pre>curl ${new URL(c.req.url).origin}/v1/messages \\
  -H "x-api-key: ${config.api_keys[0]}" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "content-type: application/json" \\
  -d '{"model": "claude-3-opus-20240229", "messages": [{"role": "user", "content": "Hello"}], "max_tokens": 100}'</pre>
  
  <h2>API Keys</h2>
  <pre>${config.api_keys.join('\n')}</pre>
</body>
</html>`;
  
  return c.html(html);
});

console.log(`🚀 Claude OAuth Proxy v${VERSION} running on http://localhost:${config.port}`);
console.log(`📊 ${config.accounts.filter((a: any) => a.enabled).length} accounts configured`);

const versionInfo = getVersionInfo();
console.log(`📋 Build: ${versionInfo.gitSha} (${versionInfo.buildEnv})`);
console.log(`🦕 Deno: ${versionInfo.deno} on ${versionInfo.platform}/${versionInfo.arch}`);

const initialStatus = accountManager.getAccountStatus();
for (const status of initialStatus) {
  console.log(`  ${status.blocked ? "🔴" : "🟢"} ${status.name}: ${status.blocked ? `Rate limited${status.remainingSeconds ? ` for ${status.remainingSeconds}s` : ''}` : "Available"}`);
}

Deno.serve({ port: config.port }, app.fetch);