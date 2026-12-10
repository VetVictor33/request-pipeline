import { baseEnvSchema, loadEnv } from '@request-pipeline/config';
import { createLogger } from '@request-pipeline/observability';

// Composition root: adapters are wired here as the relay is implemented.
const env = loadEnv(baseEnvSchema);
const logger = createLogger('relay', env.LOG_LEVEL);

logger.info('relay started (not implemented yet)');
