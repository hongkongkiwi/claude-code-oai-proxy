// Version information for Claude OAuth Proxy
export const VERSION = "1.0.0";
export const BUILD_DATE = new Date().toISOString();
export const GIT_SHA = Deno.env.get("GITHUB_SHA")?.slice(0, 7) || "unknown";
export const BUILD_ENV = Deno.env.get("NODE_ENV") || "development";

export interface VersionInfo {
  version: string;
  buildDate: string;
  gitSha: string;
  buildEnv: string;
  deno: string;
  platform: string;
  arch: string;
}

export function getVersionInfo(): VersionInfo {
  return {
    version: VERSION,
    buildDate: BUILD_DATE,
    gitSha: GIT_SHA,
    buildEnv: BUILD_ENV,
    deno: Deno.version.deno,
    platform: Deno.build.os,
    arch: Deno.build.arch,
  };
}