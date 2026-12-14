import {
  FAILURE_REASONS,
  PAYOUT,
  payoutPayloadSchema,
  REQUEST_STATUSES,
} from '@request-pipeline/domain';
import { z } from 'zod';

/** RFC 9457 problem details, used for every error response except the OAuth2 token endpoint. */
export const problemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  })
  .meta({ id: 'Problem' });

export const submitRequestHeaders = z.object({
  'idempotency-key': z
    .string()
    .min(1)
    .max(255)
    .describe(
      'Unique per client and request. Retrying with the same key replays the first response.',
    ),
});

const callbackUrl = z.url({ protocol: /^https?$/ }).describe('Webhook that receives the result.');

/** One entry per request type; `type` selects which payload schema applies. */
export const submitRequestBody = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal(PAYOUT).describe('Send money from one of your accounts.'),
        payload: payoutPayloadSchema,
        callbackUrl,
      })
      .meta({ id: 'PayoutRequest' }),
  ])
  .meta({ id: 'SubmitRequest' });

export const acceptedResponse = z
  .object({
    requestId: z.uuid(),
    status: z.literal('received'),
  })
  .meta({ id: 'Accepted' });

export const requestIdParams = z.object({ id: z.uuid() });

export const requestStatusResponse = z
  .object({
    requestId: z.uuid(),
    type: z.string(),
    status: z.enum(REQUEST_STATUSES),
    failureReason: z.enum(FAILURE_REASONS).optional().describe('Present when status is failed.'),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'RequestStatus' });

export const tokenRequestBody = z
  .object({
    grant_type: z.string().optional(),
    client_id: z.string().optional(),
    client_secret: z.string().optional(),
  })
  .meta({ id: 'TokenRequest' });

export const tokenResponse = z
  .object({
    access_token: z.string(),
    token_type: z.literal('Bearer'),
    expires_in: z.number().int(),
  })
  .meta({ id: 'TokenResponse' });

/** RFC 6749 section 5.2 error response. */
export const oauthErrorResponse = z
  .object({
    error: z.enum(['invalid_request', 'invalid_client', 'unsupported_grant_type']),
    error_description: z.string().optional(),
  })
  .meta({ id: 'OAuthError' });
