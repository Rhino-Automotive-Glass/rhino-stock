interface Size { width: number; height: number }

/** How far the white frame is from each side of the preview, as a part of it. */
export const FRAME_INSET = 0.18

/**
 * Whether the centre of a code is inside the white frame. The camera picture is
 * larger than its preview (`object-fit: cover` cuts what does not fit), and the
 * reader finds codes in all of it: also in the part nobody can see.
 */
export function isInFrame(code: { x: number; y: number } & Size, picture: Size, preview: Size): boolean {
  const scale = Math.max(preview.width / picture.width, preview.height / picture.height)
  const isInside = (centre: number, pictureSize: number, previewSize: number) => {
    const fromMiddle = Math.abs(centre - pictureSize / 2) * scale
    return fromMiddle <= previewSize * (0.5 - FRAME_INSET)
  }

  return (
    isInside(code.x + code.width / 2, picture.width, preview.width) &&
    isInside(code.y + code.height / 2, picture.height, preview.height)
  )
}
