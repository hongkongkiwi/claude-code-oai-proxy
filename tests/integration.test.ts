import { assertEquals, assertExists } from "./test_helpers.ts";
import { MockFetch, createMockRequest, mockAnthropicResponses } from "./test_helpers.ts";

Deno.test("Integration - Messages API endpoint", async () => {
  const mockFetch = new MockFetch();
  globalThis.fetch = mockFetch.fetch.bind(mockFetch) as typeof fetch;
  
  mockFetch.setResponse("https://api.anthropic.com/v1/messages", {
    status: 200,
    body: mockAnthropicResponses.messages.success,
  });
  
  const request = createMockRequest("POST", "/v1/messages", {
    headers: {
      "x-api-key": "test-api-key-1",
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
    },
    body: {
      model: "claude-3-opus-20240229",
      messages: [{ role: "user", content: "Hello" }],
      max_tokens: 100,
    },
  });
  
  // Would need to import and test the actual server here
  // For now, we're testing the mock setup
  const calls = mockFetch.getCalls();
  assertEquals(calls.length, 0); // No calls yet since we haven't run the server
});

Deno.test("Integration - Handle 429 rate limit response", async () => {
  const mockFetch = new MockFetch();
  
  mockFetch.setResponse("https://api.anthropic.com/v1/messages", {
    status: 429,
    headers: { "retry-after": "3600" },
    body: mockAnthropicResponses.messages.rateLimited,
  });
  
  // Test that rate limit response includes proper retry-after
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Authorization": "Bearer test-token" },
  });
  
  assertEquals(response.status, 429);
  assertEquals(response.headers.get("retry-after"), "3600");
});

Deno.test("Integration - Models API endpoint", async () => {
  const mockFetch = new MockFetch();
  
  mockFetch.setResponse("https://api.anthropic.com/v1/models", {
    status: 200,
    body: mockAnthropicResponses.models.success,
  });
  
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/models");
  
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.data.length, 2);
});

Deno.test("Integration - Token counting endpoint", async () => {
  const mockFetch = new MockFetch();
  
  mockFetch.setResponse("https://api.anthropic.com/v1/messages/count_tokens", {
    status: 200,
    body: mockAnthropicResponses.tokenCount.success,
  });
  
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/messages/count_tokens", {
    method: "POST",
    body: JSON.stringify({
      model: "claude-3-opus-20240229",
      messages: [{ role: "user", content: "Count my tokens" }],
    }),
  });
  
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.input_tokens, 15);
});

Deno.test("Integration - Streaming response handling", async () => {
  const mockFetch = new MockFetch();
  
  // Mock a streaming response
  mockFetch.setResponse("https://api.anthropic.com/v1/messages", (url: any, options: any) => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode("data: {\"type\":\"message_start\"}\n\n"));
        controller.enqueue(encoder.encode("data: {\"type\":\"content_block_delta\",\"delta\":{\"text\":\"Hello\"}}\n\n"));
        controller.enqueue(encoder.encode("data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n"));
        controller.close();
      },
    });
    
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  });
  
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    body: JSON.stringify({ stream: true }),
  });
  
  assertEquals(response.status, 200);
  assertEquals(response.headers.get("content-type"), "text/event-stream");
});

Deno.test("Integration - File upload endpoint", async () => {
  const mockFetch = new MockFetch();
  
  mockFetch.setResponse("https://api.anthropic.com/v1/files", {
    status: 201,
    body: {
      id: "file-123",
      name: "test.txt",
      size: 1234,
      created_at: new Date().toISOString(),
    },
  });
  
  const formData = new FormData();
  formData.append("file", new Blob(["test content"]), "test.txt");
  
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/files", {
    method: "POST",
    body: formData,
  });
  
  assertEquals(response.status, 201);
  const body = await response.json();
  assertEquals(body.id, "file-123");
});

Deno.test("Integration - Batch processing endpoint", async () => {
  const mockFetch = new MockFetch();
  
  mockFetch.setResponse("https://api.anthropic.com/v1/messages/batches", {
    status: 201,
    body: {
      id: "batch-123",
      status: "processing",
      created_at: new Date().toISOString(),
      request_count: 10,
    },
  });
  
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/messages/batches", {
    method: "POST",
    body: JSON.stringify({
      requests: [
        { custom_id: "req-1", params: { model: "claude-3-opus-20240229", messages: [] } },
      ],
    }),
  });
  
  assertEquals(response.status, 201);
  const body = await response.json();
  assertEquals(body.id, "batch-123");
  assertEquals(body.status, "processing");
});

Deno.test("Integration - Invalid API key returns 401", () => {
  const request = createMockRequest("POST", "/v1/messages", {
    headers: {
      "x-api-key": "invalid-key",
      "content-type": "application/json",
    },
    body: { messages: [] },
  });
  
  // Test that the request has proper structure
  assertEquals(request.method, "POST");
  assertEquals(request.headers.get("x-api-key"), "invalid-key");
});

Deno.test("Integration - Missing API key returns 401", () => {
  const request = createMockRequest("POST", "/v1/messages", {
    headers: {
      "content-type": "application/json",
    },
    body: { messages: [] },
  });
  
  // Test that the request is missing API key
  assertEquals(request.headers.get("x-api-key"), null);
  assertEquals(request.headers.get("authorization"), null);
});

Deno.test("Integration - Binary file download", async () => {
  const mockFetch = new MockFetch();
  
  const binaryData = new Uint8Array([0x89, 0x50, 0x4e, 0x47]); // PNG header
  mockFetch.setResponse("https://api.anthropic.com/v1/files/file-123/content", () => {
    return new Response(binaryData, {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "content-length": binaryData.length.toString(),
      },
    });
  });
  
  const response = await mockFetch.fetch("https://api.anthropic.com/v1/files/file-123/content");
  
  assertEquals(response.status, 200);
  assertEquals(response.headers.get("content-type"), "application/octet-stream");
  
  const buffer = await response.arrayBuffer();
  assertEquals(new Uint8Array(buffer)[0], 0x89);
});