import { baseEnvSchema, loadEnv } from '@request-pipeline/config';
import { createLogger } from '@request-pipeline/observability';

// Composition root: adapters are wired here as the notifier is implemented.
const env = loadEnv(baseEnvSchema);
const logger = createLogger('notifier', env.LOG_LEVEL);

logger.info('notifier started (not implemented yet)');
