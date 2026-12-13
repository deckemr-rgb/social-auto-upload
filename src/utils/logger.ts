type Level = "info" | "warn" | "error" | "debug";

function log(level: Level, scope: string, msg: string, extra?: unknown) {
  const line = `[${new Date().toISOString()}] ${level.toUpperCase()} [${scope}] ${msg}`;
  const out = level === "error" ? console.error : console.log;
  extra === undefined ? out(line) : out(line, extra);
}

export const logger = (scope: string) => ({
  info: (m: string, e?: unknown) => log("info", scope, m, e),
  warn: (m: string, e?: unknown) => log("warn", scope, m, e),
  error: (m: string, e?: unknown) => log("error", scope, m, e),
  debug: (m: string, e?: unknown) => log("debug", scope, m, e),
});
