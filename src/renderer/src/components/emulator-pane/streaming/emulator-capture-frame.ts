import { blobToBase64 } from '@/lib/clipboard/images/image-blob-png'
import { translate } from '@/i18n/i18n'

export async function captureAndroidFrame(pane: HTMLElement, fileName: string): Promise<void> {
  const canvas = pane.querySelector<HTMLCanvasElement>('canvas[data-emulator-video-frame]')
  if (!canvas || !canvas.width || !canvas.height) {
    throw new Error(
      translate(
        'emulator.capture.waitForFrame',
        'Wait for the device screen before taking a screenshot.'
      )
    )
  }
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) {
    throw new Error(translate('emulator.capture.failed', 'Could not capture the Android screen.'))
  }
  await window.api.fs.saveDownloadedFile({
    suggestedName: fileName.endsWith('.png') ? fileName : `${fileName}.png`,
    encoding: 'base64',
    content: await blobToBase64(png)
  })
}
