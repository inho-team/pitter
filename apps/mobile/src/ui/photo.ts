import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'

/** Decode within the requested bounds and release native buffers before processing the next photo. */
export async function smallerPhoto(uri: string, side: number) {
  const context = ImageManipulator.manipulate(uri, { maxWidth: side, maxHeight: side })
  try {
    const image = await context.renderAsync()
    try {
      return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 })).uri
    } finally {
      image.release()
    }
  } finally {
    context.release()
  }
}
