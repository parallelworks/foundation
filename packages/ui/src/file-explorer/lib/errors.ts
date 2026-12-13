export class CorsError extends Error {
  constructor(message?: string) {
    super(message || 'CORS issue detected.')
    this.name = 'CorsError'
  }
}

/** A storage service's HTTP refusal, for a host that calls the service without its SDK, so the
 *  explorer can name it as it does an SDK's error: by the service's error code when there is one,
 *  since one status can mean several things, and by the status otherwise. */
export class StorageResponseError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(status: number, message?: string, code?: string) {
    super(message || `Request failed with status code ${status}`)
    this.name = 'StorageResponseError'
    this.status = status
    this.code = code
  }
}
