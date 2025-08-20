import { assertEquals, assertExists } from "./test_helpers.ts";
import { AccountManager } from "../src/account_manager.ts";
import { MockKV, createTestConfig, delay } from "./test_helpers.ts";

Deno.test("AccountManager - Initialize with multiple accounts", () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  const status = manager.getAccountStatus();
  
  assertEquals(status.length, 2);
  assertEquals(status[0].name, "test-primary");
  assertEquals(status[0].priority, 1);
  assertEquals(status[1].name, "test-secondary");
  assertEquals(status[1].priority, 2);
  
  manager.cleanup();
});

Deno.test("AccountManager - Get active account returns first available", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  const account = await manager.getActiveAccount();
  
  assertExists(account);
  assertEquals(account?.name, "test-primary");
  assertEquals(account?.priority, 1);
  
  manager.cleanup();
});

Deno.test("AccountManager - Mark account as rate limited", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  // Mark primary as rate limited with Retry-After
  manager.markRateLimited("test-primary", "3600");
  
  const status = manager.getAccountStatus();
  assertEquals(status[0].blocked, true);
  assertExists(status[0].resetAt);
  assertExists(status[0].remainingSeconds);
  
  manager.cleanup();
});

Deno.test("AccountManager - Failover to next account when rate limited", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  // Mark primary as rate limited with Retry-After to avoid automatic recovery
  manager.markRateLimited("test-primary", "3600");
  
  // Should get secondary account
  const account = await manager.getActiveAccount();
  assertEquals(account?.name, "test-secondary");
  
  manager.cleanup();
});

Deno.test("AccountManager - Parse Retry-After header (seconds)", () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  // Mark with Retry-After in seconds
  manager.markRateLimited("test-primary", "3600"); // 1 hour
  
  const status = manager.getAccountStatus();
  const primary = status.find(s => s.name === "test-primary");
  
  assertExists(primary?.resetAt);
  // Should be approximately 1 hour from now
  const expectedReset = Date.now() + 3600000;
  assertEquals(Math.abs((primary?.resetAt || 0) - expectedReset) < 1000, true);
  
  manager.cleanup();
});

Deno.test("AccountManager - Parse Retry-After header (HTTP date)", () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  // Mark with Retry-After as HTTP date
  const futureDate = new Date(Date.now() + 7200000); // 2 hours from now
  manager.markRateLimited("test-primary", futureDate.toUTCString());
  
  const status = manager.getAccountStatus();
  const primary = status.find(s => s.name === "test-primary");
  
  assertExists(primary?.resetAt);
  assertEquals(Math.abs((primary?.resetAt || 0) - futureDate.getTime()) < 1000, true);
  
  manager.cleanup();
});

Deno.test("AccountManager - No Retry-After header", () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  // Mark without Retry-After header
  manager.markRateLimited("test-primary");
  
  const status = manager.getAccountStatus();
  const primary = status.find(s => s.name === "test-primary");
  
  // Should be blocked but no reset time since no Retry-After
  assertEquals(primary?.blocked, true);
  assertEquals(primary?.resetAt, undefined);
  
  manager.cleanup();
});

Deno.test("AccountManager - All accounts rate limited returns error", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  // Mark all accounts as rate limited with future reset times
  manager.markRateLimited("test-primary", "3600");
  manager.markRateLimited("test-secondary", "3600");
  
  try {
    await manager.getActiveAccount();
    assertEquals(true, false, "Should have thrown error");
  } catch (error) {
    assertEquals((error as Error).message.includes("All accounts rate limited"), true);
  }
  
  manager.cleanup();
});

Deno.test("AccountManager - Rotate to next account", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  
  const primary = config.accounts[0];
  const next = await manager.rotateToNext(primary);
  
  assertEquals(next?.name, "test-secondary");
  
  manager.cleanup();
});

Deno.test("AccountManager - Load persisted rate limits from storage", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  // Pre-store a rate limit
  const futureReset = Date.now() + 3600000; // 1 hour from now
  await mockKV.set(["rate_limit", "test-primary"], {
    blocked: true,
    blockedAt: Date.now() - 1000,
    resetAt: futureReset,
    retryAfterSeconds: 3600,
  });
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  await manager.loadRateLimitsFromStorage();
  
  const status = manager.getAccountStatus();
  const primary = status.find(s => s.name === "test-primary");
  
  assertEquals(primary?.blocked, true);
  assertEquals(primary?.resetAt, futureReset);
  
  manager.cleanup();
});

Deno.test("AccountManager - Clean up expired rate limits from storage", async () => {
  const mockKV = new MockKV();
  const config = createTestConfig();
  
  // Pre-store an expired rate limit
  const pastReset = Date.now() - 1000; // 1 second ago
  await mockKV.set(["rate_limit", "test-primary"], {
    blocked: true,
    blockedAt: Date.now() - 7200000,
    resetAt: pastReset,
    retryAfterSeconds: 3600,
  });
  
  const manager = new AccountManager(config.accounts, mockKV, config);
  await manager.loadRateLimitsFromStorage();
  
  const status = manager.getAccountStatus();
  const primary = status.find(s => s.name === "test-primary");
  
  // Should not be blocked since it expired
  assertEquals(primary?.blocked, false);
  
  // Verify it was deleted from storage
  const stored = await mockKV.get(["rate_limit", "test-primary"]);
  assertEquals(stored.value, undefined);
  
  manager.cleanup();
});