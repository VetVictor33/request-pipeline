import { randomBytes } from 'node:crypto';
import type { ClientRepository, SecretHasher } from './ports.js';

export interface ClientCredentials {
  readonly clientId: string;
  /** Shown once; only its hash is stored. */
  readonly clientSecret: string;
}

export class RegisterClient {
  constructor(
    private readonly clients: ClientRepository,
    private readonly hasher: SecretHasher,
  ) {}

  async execute(name: string): Promise<ClientCredentials> {
    const clientId = `cl_${randomBytes(12).toString('base64url')}`;
    const clientSecret = randomBytes(32).toString('base64url');
    await this.clients.insert({
      id: clientId,
      name,
      secretHash: await this.hasher.hash(clientSecret),
    });
    return { clientId, clientSecret };
  }
}
