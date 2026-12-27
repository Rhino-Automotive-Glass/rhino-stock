/** A missing or invalid Stock setting. The message names the variable, never its value. */
export class StockDeploymentError extends Error {
  readonly field: string

  constructor(field: string, message: string) {
    super(`${field}: ${message}`)
    this.name = 'StockDeploymentError'
    this.field = field
  }
}
