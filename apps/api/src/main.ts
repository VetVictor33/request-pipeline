import { composeApi } from './compose.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await composeApi(config);
await app.listen({ host: config.HOST, port: config.API_PORT });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    // Stops accepting connections, waits for in-flight requests, then closes the pool and Redis.
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      },
    );
  });
}
