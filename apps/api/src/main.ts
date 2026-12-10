import { baseEnvSchema, loadEnv } from '@request-pipeline/config';
import { createLogger } from '@request-pipeline/observability';
import Fastify from 'fastify';
import { z } from 'zod';

const env = loadEnv(baseEnvSchema.extend({ API_PORT: z.coerce.number().int().default(3000) }));
const logger = createLogger('api', env.LOG_LEVEL);

const app = Fastify();
app.get('/health', () => ({ status: 'ok' }));

await app.listen({ host: '0.0.0.0', port: env.API_PORT });
logger.info({ port: env.API_PORT }, 'api listening');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info({ signal }, 'api shutting down');
    void app.close();
  });
}
