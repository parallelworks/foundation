export class CorsError extends Error {
  constructor(message?: string) {
    super(message || 'CORS issue detected.')
    this.name = 'CorsError'
  }
}

/** A storage service's HTTP refusal, for a host that calls the service without its SDK, so the
 *  explorer can name it by its status as it does an SDK's error. */
export class StorageResponseError extends Error {
  readonly status: number

  constructor(status: number, message?: string) {
    super(message || `Request failed with status code ${status}`)
    this.name = 'StorageResponseError'
    this.status = status
  }
}
