export interface Account {
  name: string;
  access_token: string;
  refresh_token: string;
  priority: number;
  enabled: boolean;
}

export interface RateLimitInfo {
  blocked: boolean;
  blockedAt?: number;
  resetAt?: number;
  retryAfterSeconds?: number;
  retryAfterHeader?: string;
}

export interface TokenInfo {
  access: string;
  refresh: string;
  expires?: number;
}

export class AccountManager {
  private accounts: Account[];
  private rateLimits: Map<string, RateLimitInfo> = new Map();
  private kv: any;
  private config: any;
  private intervalId?: number;
  
  constructor(accounts: Account[], kv: any, config: any) {
    this.accounts = accounts
      .filter(a => a.enabled && a.access_token)
      .sort((a, b) => a.priority - b.priority);
    this.kv = kv;
    this.config = config;
    
    // Start background task to check for rate limit recovery
    this.startRateLimitRecoveryChecker();
  }
  
  private startRateLimitRecoveryChecker() {
    // Check every 30 seconds for accounts that might be available
    this.intervalId = setInterval(() => {
      this.checkRateLimitRecovery();
    }, 30000);
  }
  
  cleanup() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
    }
  }
  
  private checkRateLimitRecovery() {
    const now = Date.now();
    
    for (const [accountName, rateLimit] of this.rateLimits.entries()) {
      if (rateLimit.blocked && rateLimit.resetAt && now >= rateLimit.resetAt) {
        console.log(`[${new Date().toISOString()}] Account ${accountName} cooldown expired, re-enabling`);
        this.rateLimits.delete(accountName);
      }
    }
  }
  
  async getActiveAccount(): Promise<Account | null> {
    const now = Date.now();
    
    for (const account of this.accounts) {
      const rateLimit = this.rateLimits.get(account.name);
      
      // Check if account is still rate limited
      if (rateLimit?.blocked) {
        if (rateLimit.resetAt && now < rateLimit.resetAt) {
          const remainingTime = Math.ceil((rateLimit.resetAt - now) / 1000);
          console.log(`[${account.name}] Rate limited for ${remainingTime} more seconds`);
          continue;
        } else {
          // Cooldown might have expired
          console.log(`[${account.name}] Checking if rate limit expired...`);
          this.rateLimits.delete(account.name);
        }
      }
      
      // Get stored token or use config token
      const stored = await this.kv.get(["oauth", account.name]) as { value: TokenInfo | null };
      
      if (stored.value) {
        // Use stored token, refresh if needed
        if (stored.value.expires && stored.value.expires < now) {
          const refreshed = await this.refreshToken(account, stored.value.refresh);
          if (refreshed) {
            account.access_token = refreshed;
          } else {
            console.error(`[${account.name}] Failed to refresh token, skipping`);
            continue;
          }
        } else {
          account.access_token = stored.value.access;
        }
      } else if (account.access_token) {
        // Store initial token from config
        await this.kv.set(["oauth", account.name], {
          access: account.access_token,
          refresh: account.refresh_token,
          expires: account.refresh_token ? now + 3600000 : undefined, // Only set expiry if we can refresh
        });
      }
      
      return account;
    }
    
    // All accounts are rate limited
    let soonestReset: number | undefined;
    let soonestAccount: string | undefined;
    
    for (const [name, rateLimit] of this.rateLimits.entries()) {
      if (rateLimit.resetAt && (!soonestReset || rateLimit.resetAt < soonestReset)) {
        soonestReset = rateLimit.resetAt;
        soonestAccount = name;
      }
    }
    
    if (soonestReset && soonestAccount) {
      const waitSeconds = Math.ceil((soonestReset - now) / 1000);
      throw new Error(`All accounts rate limited. ${soonestAccount} available in ${waitSeconds} seconds`);
    }
    
    throw new Error("No available OAuth accounts");
  }
  
  async refreshToken(account: Account, refreshToken: string): Promise<string | null> {
    if (!refreshToken) {
      return null;
    }
    
    try {
      const response = await fetch(`${this.config.anthropic.oauth_endpoint}/token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      });
      
      if (!response.ok) {
        console.error(`[${account.name}] Token refresh failed: ${response.status}`);
        return null;
      }
      
      const data = await response.json();
      
      // Store new tokens
      await this.kv.set(["oauth", account.name], {
        access: data.access_token,
        refresh: data.refresh_token || refreshToken,
        expires: data.expires_in ? Date.now() + (data.expires_in * 1000) : undefined,
      });
      
      console.log(`[${account.name}] Token refreshed`);
      return data.access_token;
    } catch (error) {
      console.error(`[${account.name}] Token refresh error:`, error);
      return null;
    }
  }
  
  markRateLimited(accountName: string, retryAfterHeader?: string) {
    const now = Date.now();
    let resetTime: number | undefined;
    
    if (retryAfterHeader) {
      // Parse Retry-After header - could be seconds or HTTP date
      const retryAfterNum = parseInt(retryAfterHeader);
      
      if (!isNaN(retryAfterNum)) {
        // It's seconds
        resetTime = now + (retryAfterNum * 1000);
        console.log(`[${accountName}] Rate limited for ${retryAfterNum} seconds`);
      } else {
        // Try to parse as HTTP date
        const date = new Date(retryAfterHeader);
        if (!isNaN(date.getTime())) {
          resetTime = date.getTime();
          const seconds = Math.ceil((resetTime - now) / 1000);
          console.log(`[${accountName}] Rate limited until ${retryAfterHeader} (${seconds} seconds)`);
        } else {
          // Can't parse, just store the header value
          console.log(`[${accountName}] Rate limited with Retry-After: ${retryAfterHeader}`);
        }
      }
    } else {
      // No Retry-After header, we don't know when it will reset
      console.log(`[${accountName}] Rate limited (no Retry-After header)`);
    }
    
    const rateLimit: RateLimitInfo = {
      blocked: true,
      blockedAt: now,
      resetAt: resetTime,
      retryAfterHeader: retryAfterHeader,
      retryAfterSeconds: resetTime ? Math.ceil((resetTime - now) / 1000) : undefined,
    };
    
    this.rateLimits.set(accountName, rateLimit);
    
    // Store in KV for persistence
    this.kv.set(["rate_limit", accountName], rateLimit);
  }
  
  async rotateToNext(currentAccount: Account): Promise<Account | null> {
    const currentIndex = this.accounts.findIndex(a => a.name === currentAccount.name);
    const nextAccounts = [
      ...this.accounts.slice(currentIndex + 1),
      ...this.accounts.slice(0, currentIndex),
    ];
    
    const now = Date.now();
    
    for (const account of nextAccounts) {
      const rateLimit = this.rateLimits.get(account.name);
      
      // Check if this account is available
      if (!rateLimit?.blocked || (rateLimit.resetAt && now >= rateLimit.resetAt)) {
        console.log(`[Failover] Switching from ${currentAccount.name} to ${account.name}`);
        
        // Clear expired rate limit
        if (rateLimit?.resetAt && now >= rateLimit.resetAt) {
          this.rateLimits.delete(account.name);
        }
        
        return account;
      }
    }
    
    return null;
  }
  
  async loadRateLimitsFromStorage() {
    const now = Date.now();
    
    for (const account of this.accounts) {
      const stored = await this.kv.get(["rate_limit", account.name]) as { value: RateLimitInfo | null };
      if (stored.value) {
        // Check if still valid
        if (stored.value.resetAt && stored.value.resetAt > now) {
          this.rateLimits.set(account.name, stored.value);
          const remaining = Math.ceil((stored.value.resetAt - now) / 1000);
          console.log(`[${account.name}] Loaded rate limit, ${remaining} seconds remaining`);
        } else {
          // Expired, clean up
          await this.kv.delete(["rate_limit", account.name]);
        }
      }
    }
  }
  
  getAccountStatus(): Array<{
    name: string;
    priority: number;
    blocked: boolean;
    resetAt?: number;
    retryAfterHeader?: string;
    remainingSeconds?: number;
  }> {
    const now = Date.now();
    
    return this.accounts.map(account => {
      const rateLimit = this.rateLimits.get(account.name);
      const status: any = {
        name: account.name,
        priority: account.priority,
        blocked: rateLimit?.blocked || false,
      };
      
      if (rateLimit?.blocked) {
        status.retryAfterHeader = rateLimit.retryAfterHeader;
        if (rateLimit.resetAt) {
          status.resetAt = rateLimit.resetAt;
          status.remainingSeconds = Math.max(0, Math.ceil((rateLimit.resetAt - now) / 1000));
        }
      }
      
      return status;
    });
  }
  
  getNextAvailableTime(): { seconds: number; accountName: string } | null {
    const now = Date.now();
    let soonestReset: number | undefined;
    let soonestAccount: string | undefined;
    
    for (const [name, rateLimit] of this.rateLimits.entries()) {
      if (rateLimit.blocked && rateLimit.resetAt) {
        if (!soonestReset || rateLimit.resetAt < soonestReset) {
          soonestReset = rateLimit.resetAt;
          soonestAccount = name;
        }
      }
    }
    
    if (soonestReset && soonestAccount) {
      return {
        seconds: Math.max(0, Math.ceil((soonestReset - now) / 1000)),
        accountName: soonestAccount,
      };
    }
    
    return null;
  }
}