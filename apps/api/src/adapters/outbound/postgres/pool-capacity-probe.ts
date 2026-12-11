import type { Pool } from '@request-pipeline/database';
import type { CapacityProbe } from '../../../application/ports.js';

/** Reports overload when too many callers are already queued for a database connection. */
export class PoolCapacityProbe implements CapacityProbe {
  constructor(
    private readonly pool: Pool,
    private readonly maxWaiting: number,
  ) {}

  isOverloaded(): boolean {
    return this.pool.waitingCount >= this.maxWaiting;
  }
}
