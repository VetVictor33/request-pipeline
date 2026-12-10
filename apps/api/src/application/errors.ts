/** A dependency (database, cache) cannot serve requests right now; callers may retry later. */
export class DependencyUnavailableError extends Error {
  constructor(dependency: string, options?: ErrorOptions) {
    super(`${dependency} unavailable`, options);
    this.name = 'DependencyUnavailableError';
  }
}
