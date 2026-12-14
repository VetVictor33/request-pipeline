import { buildProviderApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = buildProviderApp({
  logLevel: config.LOG_LEVEL,
  failureRate: config.PROVIDER_FAILURE_RATE,
  latencyMs: config.PROVIDER_LATENCY_MS,
});
await app.listen({ host: config.HOST, port: config.PAYOUT_PROVIDER_PORT });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
