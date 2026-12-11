import { REQUEST_RECEIVED } from '@request-pipeline/domain';
import {
  eventDataSchemas,
  PermanentError,
  type CloudEvent,
  type MessageHandler,
} from '@request-pipeline/messaging';
import { RequestNotFoundError, type ProcessRequest } from '../../../application/process-request.js';

/**
 * Routes events to use cases by versioned type. Unknown types and invalid data are permanent
 * failures: retrying would not fix them, so they go to the dead-letter queue.
 */
export function eventHandler(processRequest: ProcessRequest): MessageHandler {
  return async (event: CloudEvent) => {
    if (event.type !== REQUEST_RECEIVED) {
      throw new PermanentError(`Unsupported event type ${event.type}`);
    }
    const data = eventDataSchemas[REQUEST_RECEIVED].safeParse(event.data);
    if (!data.success) {
      throw new PermanentError(`Invalid ${event.type} data: ${data.error.message}`);
    }
    try {
      await processRequest.execute(data.data.requestId);
    } catch (error) {
      if (error instanceof RequestNotFoundError) {
        throw new PermanentError(error.message, { cause: error });
      }
      throw error;
    }
  };
}
