import type { FastifyReply } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { z } from 'zod';
import type { IssueToken } from '../../../application/issue-token.js';
import { oauthErrorResponse, tokenRequestBody, tokenResponse } from './schemas.js';

type OAuthError = z.infer<typeof oauthErrorResponse>;

interface Credentials {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Reads `Authorization: Basic base64(urlencode(id):urlencode(secret))` (RFC 6749 section 2.3.1). */
function basicCredentials(header: string | undefined): Credentials | undefined {
  const [scheme, encoded] = header?.split(' ') ?? [];
  if (scheme?.toLowerCase() !== 'basic' || !encoded) {
    return undefined;
  }
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) {
    return undefined;
  }
  try {
    return {
      clientId: decodeURIComponent(decoded.slice(0, separator)),
      clientSecret: decodeURIComponent(decoded.slice(separator + 1)),
    };
  } catch {
    return undefined;
  }
}

function oauthError(reply: FastifyReply, status: 400 | 401, body: OAuthError): FastifyReply {
  if (status === 401) {
    reply.header('www-authenticate', 'Basic realm="request-pipeline"');
  }
  return reply.code(status).header('cache-control', 'no-store').send(body);
}

export function tokenRoutes(issueToken: IssueToken): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.post(
      '/oauth/token',
      {
        schema: {
          summary: 'Issue an access token (OAuth2 client credentials grant)',
          tags: ['auth'],
          consumes: ['application/x-www-form-urlencoded'],
          body: tokenRequestBody,
          response: { 200: tokenResponse, 400: oauthErrorResponse, 401: oauthErrorResponse },
        },
        // Malformed bodies get an OAuth2 error, not problem details.
        errorHandler: (error, _request, reply) => {
          if (error.statusCode !== undefined && error.statusCode < 500) {
            void oauthError(reply, 400, { error: 'invalid_request' });
            return;
          }
          throw error;
        },
      },
      async (request, reply) => {
        const {
          grant_type: grantType,
          client_id: clientId,
          client_secret: clientSecret,
        } = request.body;
        if (grantType === undefined) {
          return oauthError(reply, 400, {
            error: 'invalid_request',
            error_description: 'grant_type is required',
          });
        }
        if (grantType !== 'client_credentials') {
          return oauthError(reply, 400, { error: 'unsupported_grant_type' });
        }
        const credentials =
          basicCredentials(request.headers.authorization) ??
          (clientId !== undefined && clientSecret !== undefined
            ? { clientId, clientSecret }
            : undefined);
        const token =
          credentials && (await issueToken.execute(credentials.clientId, credentials.clientSecret));
        if (!token) {
          return oauthError(reply, 401, { error: 'invalid_client' });
        }
        return reply.header('cache-control', 'no-store').send({
          access_token: token.value,
          token_type: 'Bearer',
          expires_in: token.expiresInSeconds,
        });
      },
    );
    done();
  };
}
