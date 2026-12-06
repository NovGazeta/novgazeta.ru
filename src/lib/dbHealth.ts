/**
 * Per-isolate flag: primary DB failed during this process/request window.
 * Cleared at the start of each middleware request.
 */

let degraded = false;
let lastMessage = '';

export function clearDbDegraded(): void {
  degraded = false;
  lastMessage = '';
}

export function markDbDegraded(error: unknown): void {
  degraded = true;
  const message = error instanceof Error ? error.message : String(error);
  lastMessage = message.replace(/\s+/g, ' ').trim().slice(0, 240);
  console.error(`[db] unavailable: ${lastMessage}`);
}

export function isDbDegraded(): boolean {
  return degraded;
}

export function getDbDegradedMessage(): string {
  return lastMessage;
}
