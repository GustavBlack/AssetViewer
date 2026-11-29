// Structured load-error taxonomy — the Format Gate's one error language.
// Every loader throws LoadError (never bare strings); ViewerApp and the status
// bar branch on `code`, so UI behavior is a function of the error type.

export type LoadErrorCode =
  | 'unsupported-format'
  | 'sniff-mismatch'
  | 'too-large'
  | 'too-many-points'
  | 'too-many-triangles'
  | 'decode-failed'
  | 'sidecar-missing'
  | 'engine-unavailable'
  | 'feature-unsupported'

export class LoadError extends Error {
  readonly code: LoadErrorCode
  readonly userMessage: string
  readonly detail?: string

  constructor(code: LoadErrorCode, userMessage: string, detail?: string) {
    super(userMessage)
    this.name = 'LoadError'
    this.code = code
    this.userMessage = userMessage
    this.detail = detail
  }
}

/** Wrap any third-party parse failure as a decode-failed LoadError. */
export function asLoadError(err: unknown): LoadError {
  if (err instanceof LoadError) return err
  const message = err instanceof Error ? err.message : String(err)
  return new LoadError('decode-failed', message, err instanceof Error ? err.stack : undefined)
}
