import { DatabaseUnavailableError } from '@request-pipeline/database';
import { DependencyUnavailableError } from '../../../application/errors.js';

/** Maps database infrastructure errors to the application's error types. */
export async function translateErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof DatabaseUnavailableError) {
      throw new DependencyUnavailableError('database', { cause: error });
    }
    throw error;
  }
}
