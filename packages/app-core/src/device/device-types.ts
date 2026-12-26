/**
 * The screen side of one device WS connection: splits off the state, and decodes JPEG (iOS) and H.264 (Android) frames into images to draw.
 * Takes browser features (createImageBitmap, VideoDecoder) through deps so it can be tested without React.
 */
export type DeviceStreamDeps = {
  createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>
  VideoDecoder?: typeof VideoDecoder
  EncodedVideoChunk?: typeof EncodedVideoChunk
  /**
   * If present, switches a hardware decoder that yields no images from its frames to software. Becomes true after switching,
   * so it carries over a reconnect. Without it, uses only the decoder the browser picks.
   */
  softDecode?: boolean
}

/** An image that can be drawn (ImageBitmap, VideoFrame). The stream closes it after drawing. */
export type DeviceImage = CanvasImageSource & { close(): void }
