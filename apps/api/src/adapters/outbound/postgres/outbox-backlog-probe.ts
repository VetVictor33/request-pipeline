import type { Pool } from '@request-pipeline/database';
import type { CapacityProbe } from '../../../application/ports.js';

/**
 * Reports overload when too many outbox events wait to be published (relay or broker down). Samples
 * in the background so requests never wait on this query; the count stops at the threshold, so the
 * query stays cheap however large the backlog grows.
 */
export class OutboxBacklogProbe implements CapacityProbe {
  private overloaded = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly pool: Pool,
    private readonly maxBacklog: number,
    private readonly sampleIntervalMs: number,
    private readonly onError: (error: unknown) => void,
  ) {}

  start(): void {
    void this.sample();
    this.timer = setInterval(() => void this.sample(), this.sampleIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  isOverloaded(): boolean {
    return this.overloaded;
  }

  async sample(): Promise<void> {
    try {
      const result = await this.pool.query<{ backlog: number }>(
        `SELECT count(*)::int AS backlog FROM (
           SELECT 1 FROM outbox_events WHERE published_at IS NULL LIMIT $1
         ) pending`,
        [this.maxBacklog],
      );
      this.overloaded = (result.rows[0]?.backlog ?? 0) >= this.maxBacklog;
    } catch (error) {
      // Keep the last known state; database outages are reported by the request path.
      this.onError(error);
    }
  }
}
