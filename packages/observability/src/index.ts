import { pino, type Logger } from 'pino';

export type { Logger } from 'pino';

// OpenTelemetry tracing and metrics are wired in Phase 6.
export function createLogger(service: string, level = 'info'): Logger {
  return pino({ name: service, level });
}
