import { PAYOUT_RESERVED, REQUEST_RECEIVED } from '@request-pipeline/domain';
import {
  eventDataSchemas,
  PermanentError,
  type CloudEvent,
  type EventData,
  type KnownEventType,
  type MessageHandler,
} from '@request-pipeline/messaging';
import { InvalidPayoutOrderError, NotFoundError } from '../../../application/errors.js';
import type { ExecutePayout, ExecutePayoutResult } from '../../../application/execute-payout.js';
import type { StartPayout, StartPayoutResult } from '../../../application/start-payout.js';

/** Validates the event against its versioned schema. Unknown types and bad data cannot be retried. */
function parse<T extends KnownEventType>(event: CloudEvent, type: T): EventData<T> {
  if (event.type !== type) {
    throw new PermanentError(`Unsupported event type ${event.type}`);
  }
  const data = eventDataSchemas[type].safeParse(event.data);
  if (!data.success) {
    throw new PermanentError(`Invalid ${event.type} data: ${data.error.message}`);
  }
  return data.data as EventData<T>;
}

/** Errors no retry can fix go straight to the dead-letter queue; the rest are retried. */
async function classifyErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof InvalidPayoutOrderError) {
      throw new PermanentError(error.message, { cause: error });
    }
    throw error;
  }
}

/** Saga step 1, on `request.received.v1`. */
export function requestReceivedHandler(
  startPayout: Pick<StartPayout, 'execute'>,
  onResult: (result: StartPayoutResult, event: CloudEvent) => void = () => undefined,
): MessageHandler {
  return async (event) => {
    const { requestId } = parse(event, REQUEST_RECEIVED);
    const result = await classifyErrors(() =>
      startPayout.execute({ messageId: event.id, requestId }),
    );
    onResult(result, event);
  };
}

/** Saga step 2, on `payout.reserved.v1`. */
export function payoutReservedHandler(
  executePayout: Pick<ExecutePayout, 'execute'>,
  onResult: (result: ExecutePayoutResult, event: CloudEvent) => void = () => undefined,
): MessageHandler {
  return async (event) => {
    const { requestId } = parse(event, PAYOUT_RESERVED);
    const result = await classifyErrors(() => executePayout.execute(requestId));
    onResult(result, event);
  };
}
