import { baseEnvSchema, loadEnv } from '@request-pipeline/config';
import { createLogger } from '@request-pipeline/observability';

// Composition root: adapters are wired here as the worker is implemented.
const env = loadEnv(baseEnvSchema);
const logger = createLogger('worker', env.LOG_LEVEL);

logger.info('worker started (not implemented yet)');
