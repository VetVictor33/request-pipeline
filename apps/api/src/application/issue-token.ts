import type { AccessToken, ClientRepository, SecretHasher, TokenService } from './ports.js';

/** OAuth2 client credentials grant: exchanges a client id and secret for an access token. */
export class IssueToken {
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly clients: ClientRepository,
    private readonly hasher: SecretHasher,
    private readonly tokens: TokenService,
  ) {}

  async execute(clientId: string, clientSecret: string): Promise<AccessToken | undefined> {
    const client = await this.clients.findById(clientId);
    // Verify against a dummy hash for unknown clients so response time does not reveal which ids exist.
    this.dummyHash ??= this.hasher.hash('dummy-secret');
    const hash = client?.secretHash ?? (await this.dummyHash);
    const valid = await this.hasher.verify(clientSecret, hash);
    if (!client || !valid) {
      return undefined;
    }
    return this.tokens.issue(client.id);
  }
}
