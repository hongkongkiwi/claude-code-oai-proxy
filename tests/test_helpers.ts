import { assertEquals, assertExists, assertRejects } from "https://deno.land/std@0.210.0/assert/mod.ts";

export { assertEquals, assertExists, assertRejects };

// Mock KV store for testing
export class MockKV {
  private store: Map<string, any> = new Map();
  
  async get(key: string[]): Promise<{ value: any }> {
    const keyStr = key.join(":");
    return { value: this.store.get(keyStr) };
  }
  
  async set(key: string[], value: any): Promise<void> {
    const keyStr = key.join(":");
    this.store.set(keyStr, value);
  }
  
  async delete(key: string[]): Promise<void> {
    const keyStr = key.join(":");
    this.store.delete(keyStr);
  }
  
  clear() {
    this.store.clear();
  }
}

// Mock fetch for testing
export class MockFetch {
  private responses: Map<string, any> = new Map();
  private calls: Array<{ url: string; options: any }> = [];
  
  setResponse(url: string, response: any) {
    this.responses.set(url, response);
  }
  
  async fetch(url: string, options?: any): Promise<Response> {
    this.calls.push({ url, options });
    
    const response = this.responses.get(url);
    if (!response) {
      return new Response("Not found", { status: 404 });
    }
    
    if (typeof response === "function") {
      return response(url, options);
    }
    
    return new Response(JSON.stringify(response.body), {
      status: response.status || 200,
      headers: response.headers || { "Content-Type": "application/json" },
    });
  }
  
  getCalls() {
    return this.calls;
  }
  
  clear() {
    this.responses.clear();
    this.calls = [];
  }
}

// Test configuration builder
export function createTestConfig(overrides: any = {}) {
  return {
    port: 8000,
    accounts: [
      {
        name: "test-primary",
        access_token: "test-token-1",
        refresh_token: "test-refresh-1",
        priority: 1,
        enabled: true,
      },
      {
        name: "test-secondary",
        access_token: "test-token-2",
        refresh_token: "test-refresh-2",
        priority: 2,
        enabled: true,
      },
    ],
    api_keys: ["test-api-key-1", "test-api-key-2"],
    anthropic: {
      base_url: "https://api.anthropic.com",
      oauth_endpoint: "https://api.claude.ai/oauth",
      timeout: 5000,
      retry_attempts: 2,
      retry_delay: 100,
    },
    rate_limit: {
      track: true,
      fallover_on_429: true,
      cooldown_minutes: 1,
    },
    logging: {
      level: "error",
      log_requests: false,
      log_responses: false,
    },
    ...overrides,
  };
}

// Helper to create mock HTTP request
export function createMockRequest(
  method: string,
  path: string,
  options: {
    headers?: Record<string, string>;
    body?: any;
    query?: Record<string, string>;
  } = {}
) {
  const url = new URL(`http://localhost:8000${path}`);
  if (options.query) {
    Object.entries(options.query).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });
  }
  
  const headers = new Headers(options.headers || {});
  
  return new Request(url.toString(), {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
}

// Helper to wait for async operations
export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Mock Anthropic API responses
export const mockAnthropicResponses = {
  messages: {
    success: {
      id: "msg_test",
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: "Hello! How can I help you?" }],
      model: "claude-3-opus-20240229",
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 20 },
    },
    rateLimited: {
      error: {
        type: "rate_limit_error",
        message: "Rate limit exceeded",
      },
    },
    invalid: {
      error: {
        type: "invalid_request_error",
        message: "Invalid request",
      },
    },
  },
  models: {
    success: {
      data: [
        { id: "claude-3-opus-20240229", object: "model" },
        { id: "claude-3-sonnet-20240229", object: "model" },
      ],
    },
  },
  tokenCount: {
    success: {
      input_tokens: 15,
      output_tokens: 0,
    },
  },
};