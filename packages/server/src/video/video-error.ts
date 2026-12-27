/** Why a video command could not be accepted. status is the HTTP status. */
export class VideoError extends Error {
  constructor(
    readonly code: 'bad_request' | 'not_found' | 'video_unavailable' | 'conflict',
    message: string,
    /** The engine's exit code (when the engine refused). */
    readonly exit?: number | null,
  ) {
    super(message)
  }
  get status(): 400 | 404 {
    return this.code === 'not_found' ? 404 : 400
  }
}
