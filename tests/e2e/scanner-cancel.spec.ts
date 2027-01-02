import { expect, test } from '@playwright/test'
import { signInAs } from './helpers.ts'
import { launchWithCamera } from './qr-video.ts'

for (const { name, path } of [
  { name: 'Entrada', path: '/racks?rack=A14' },
  { name: 'Salida', path: '/racks?modo=salida' },
  { name: 'Mover', path: '/racks?modo=mover' },
]) {
  test(`${name}: cancelling the scanner releases the camera and allows restarting`, async () => {
    await launchWithCamera([[null, 5]], async (context) => {
      await signInAs(context, 'editor')
      const page = await context.newPage()
      await page.goto(path)
      if (name === 'Salida') await page.getByRole('radio', { name: 'Vendida' }).check()

      const start = page.getByRole('button', { name: 'Empezar a escanear', exact: true })
      const cancel = page.getByRole('button', { name: 'Cancelar escaneo', exact: true })
      const video = page.locator('video')
      for (let attempt = 0; attempt < 2; attempt++) {
        await start.click()
        await expect(cancel).toBeVisible()
        await expect.poll(() => video.evaluate((element: HTMLVideoElement) =>
          (element.srcObject as MediaStream | null)?.getVideoTracks()[0]?.readyState
        )).toBe('live')
        const track = await video.evaluateHandle((element: HTMLVideoElement) =>
          (element.srcObject as MediaStream).getVideoTracks()[0]
        )
        await cancel.click()
        await expect(start).toBeVisible()
        await expect(video).toHaveCount(0)
        await expect.poll(() => track.evaluate((mediaTrack) => mediaTrack.readyState)).toBe('ended')
        await track.dispose()
        await expect(page.getByLabel('Número de la etiqueta')).toBeVisible()
      }
    })
  })
}
