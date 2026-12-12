import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber, pieceUrl } from '../../src/app/lib/pieces/labels.ts'
import { PRODUCT, asRole, printLabels, sql } from '../api/session.ts'
import { signInAs } from './helpers.ts'
import { launchWithCamera } from './qr-video.ts'

const no = (id: number) => `No. ${formatPieceNumber(id)}`
const history = (id: number) =>
  sql(`SELECT string_agg(action, ',' ORDER BY id) FROM public.stock_piece_events WHERE piece_id = ${id}`)
const state = (id: number) =>
  sql(`SELECT concat_ws('@', status, ubicacion) FROM public.stock_pieces WHERE id = ${id}`)
const putIn = (id: number, rack: string) =>
  asRole('admin', `SELECT public.scan_stock_piece_in(${id}, '${rack}', gen_random_uuid())`)

const scans = (page: Page) => page.getByRole('list', { name: 'Escaneadas' }).getByRole('listitem')
const alert = (page: Page) => page.getByRole('alertdialog')

async function chooseRack(page: Page, rack: string) {
  await page.getByLabel('Rack', { exact: true }).fill(rack)
  await page.getByRole('button', { name: 'Usar este rack' }).click()
}

async function type(page: Page, id: number) {
  await page.getByLabel('Número de la etiqueta').fill(formatPieceNumber(id))
  await page.getByRole('button', { name: 'Agregar' }).click()
}

const openFromMenu = async (page: Page) => {
  await page.getByRole('button', { name: 'User menu' }).click()
  await page.getByRole('link', { name: 'Escanear piezas' }).click()
}

async function startScanning(page: Page, rack = 'a14') {
  await page.goto('/escanear')
  await chooseRack(page, rack)
  await page.getByRole('button', { name: 'Empezar a escanear' }).click()
}

test.beforeEach(() => { sql('TRUNCATE public.stock_pieces, public.stock_piece_events') })

test('a label held in view is added once, and everything comes from this app', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[pieceUrl(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await startScanning(page)

    await expect(scans(page)).toHaveText([new RegExp(`✓.*${PRODUCT.code}.*${no(id)}.*A14`)])
    await page.waitForTimeout(3000)
    await expect(scans(page)).toHaveCount(1)
    await expect(alert(page)).toHaveCount(0)
    expect(history(id)).toBe('printed,scanned_in')
    expect(state(id)).toBe('in_rack@A14')

    expect(requests.filter((url) => url.includes('.wasm'))).toEqual([
      expect.stringMatching(/^http:\/\/localhost:3100\/zxing_reader\.wasm/),
    ])
    expect(requests.filter((url) => !url.startsWith('http://localhost:3100') && !url.startsWith('blob:') && !url.startsWith('data:'))).toEqual([])
  })
})

test('the same piece scanned again raises an alert and is not counted twice', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[pieceUrl(id), 2], [null, 2.5]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)

    await expect(alert(page)).toContainText(`${no(id)} ya está en A14`, { timeout: 15_000 })
    await expect(alert(page)).toContainText('editor@example.test')
    await expect(alert(page)).toContainText(String(new Date().getFullYear()))
    const before = await scans(page).count()
    await page.waitForTimeout(5000)
    await expect(scans(page)).toHaveCount(before)
    expect(history(id)).toBe('printed,scanned_in')

    await alert(page).getByRole('button', { name: 'Entendido' }).click()
    await expect(alert(page)).toHaveCount(0)
  })
})

test('closing an alert with the label still in view does not bring it back', async () => {
  const [id] = printLabels(1)
  putIn(id, 'A14')
  await launchWithCamera([[pieceUrl(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(alert(page)).toContainText(`${no(id)} ya está en A14`)
    await expect(alert(page)).toContainText('admin@example.test')
    await page.waitForTimeout(2500)
    await alert(page).getByRole('button', { name: 'Entendido' }).click()
    await page.waitForTimeout(2500)
    await expect(alert(page)).toHaveCount(0)
    await expect(scans(page)).toHaveCount(1)
  })
})

test('a piece from another rack can be moved', async () => {
  const [id] = printLabels(1)
  putIn(id, 'B35')
  await launchWithCamera([[pieceUrl(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(alert(page)).toContainText(`${no(id)} ya está en B35`)
    expect(state(id)).toBe('in_rack@B35')
    await alert(page).getByRole('button', { name: 'Mover a A14' }).click()
    await expect(alert(page)).toHaveCount(0)
    await expect(scans(page).first()).toHaveText(/✓.*movida a A14/)
    expect(state(id)).toBe('in_rack@A14')
  })
})

test('a sold piece can return to stock', async () => {
  const [id] = printLabels(1)
  putIn(id, 'B35')
  asRole('admin', `SELECT public.scan_stock_pieces_out(ARRAY[${id}]::bigint[], 'sold', gen_random_uuid())`)
  await launchWithCamera([[pieceUrl(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(alert(page)).toContainText(`${no(id)} ya salió del stock (vendida)`)
    await alert(page).getByRole('button', { name: 'Regresar al stock' }).click()
    await expect(scans(page).first()).toHaveText(/✓.*regresó al stock/)
    expect(state(id)).toBe('in_rack@A14')
  })
})

test('codes that are not our labels, cancelled labels and numbers nobody printed', async () => {
  const [cancelled] = printLabels(1)
  asRole('admin', `SELECT public.cancel_stock_label(${cancelled}, gen_random_uuid())`)
  await launchWithCamera([['https://example.com/menu', 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(alert(page)).toContainText('Este código no es una etiqueta de Rhino Stock')
    await alert(page).getByRole('button', { name: 'Entendido' }).click()
    await expect(scans(page)).toHaveCount(0)

    await page.getByLabel('Número de la etiqueta').fill(String(cancelled))
    await page.getByRole('button', { name: 'Agregar' }).click()
    await expect(alert(page)).toContainText(`La etiqueta ${no(cancelled)} está cancelada`)
    await alert(page).getByRole('button', { name: 'Entendido' }).click()

    await page.getByLabel('Número de la etiqueta').fill('999999')
    await page.getByRole('button', { name: 'Agregar' }).click()
    await expect(alert(page)).toContainText('La etiqueta No. 999999 no existe')
  })
})

test('without connection a scan is never shown as saved, and is saved later', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[pieceUrl(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await page.route('**/api/pieces/in', (route) => route.abort())
    await startScanning(page)
    await expect(scans(page)).toHaveText([/No guardado.*Sin conexión/])
    await expect(scans(page).first()).not.toContainText('✓')
    expect(state(id)).toBe('printed')

    const left = page.waitForEvent('dialog')
    const closing = page.close({ runBeforeUnload: true })
    const dialog = await left
    expect(dialog.type()).toBe('beforeunload')
    await dialog.dismiss()
    await closing

    page.once('dialog', (question) => question.dismiss())
    await page.getByRole('link', { name: /Rhino Stock/ }).click()
    await expect(page).toHaveURL(/\/escanear$/)

    await page.unroute('**/api/pieces/in')
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(id)}`)], { timeout: 15_000 })
    expect(history(id)).toBe('printed,scanned_in')
  })
})

test('when the session ends the scan is not saved and the person is told', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[pieceUrl(id), 1], [null, 60]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await page.goto('/escanear')
    await page.getByLabel('Rack', { exact: true }).fill('A14')
    await page.getByRole('button', { name: 'Usar este rack' }).click()
    await context.clearCookies()
    await page.getByLabel('Número de la etiqueta').fill(String(id))
    await page.getByRole('button', { name: 'Agregar' }).click()
    await expect(scans(page)).toHaveText([/No guardado.*Tu sesión terminó/])
    expect(state(id)).toBe('printed')

    await signInAs(context, 'editor')
    await scans(page).getByRole('button', { name: 'Reintentar' }).click()
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(id)}`)])
  })
})

test('changing the rack keeps the earlier scans where they were', async () => {
  const [first, second] = printLabels(2)
  await launchWithCamera([[null, 5]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await page.goto('/escanear')
    await page.getByLabel('Rack', { exact: true }).fill('A14')
    await page.getByRole('button', { name: 'Usar este rack' }).click()
    const type = async (id: number) => {
      await page.getByLabel('Número de la etiqueta').fill(formatPieceNumber(id))
      await page.getByRole('button', { name: 'Agregar' }).click()
    }
    await type(first)
    await page.getByRole('button', { name: 'Cambiar', exact: true }).click()
    await page.getByLabel('Rack', { exact: true }).fill('b 35')
    await page.getByRole('button', { name: 'Usar este rack' }).click()
    await type(second)
    await expect(scans(page)).toHaveText([/✓.*B 35/, /✓.*A14/])
    expect([state(first), state(second)]).toEqual(['in_rack@A14', 'in_rack@B 35'])
  })
})

test('only the label inside the white frame is scanned', async () => {
  const [aimed, neighbour] = printLabels(2)
  // An upright phone: the preview does not show the top of this picture.
  await launchWithCamera([
    [[{ text: pieceUrl(aimed), x: 0.5, y: 0.5 }, { text: pieceUrl(neighbour), x: 0.5, y: 0.12 }], 5],
    [null, 2],
    [pieceUrl(neighbour), 3],
    [null, 30],
  ], async (context) => {
    // A phone turns the picture upright by itself. Chrome on a computer would
    // cut this video to the size the app asks for, so here it asks for none.
    await context.addInitScript(() => {
      const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = () => open({ video: true })
    })
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(scans(page).last()).toHaveText(/✓/)
    expect(await page.evaluate(() => {
      const { videoWidth, videoHeight } = document.querySelector('video')!
      return videoHeight > videoWidth
    })).toBe(true)
    await page.waitForTimeout(1500)
    expect([state(aimed), state(neighbour)]).toEqual(['in_rack@A14', 'printed'])

    // Aimed at for the first time: a new piece, not a duplicate.
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(neighbour)}`), new RegExp(`✓.*${no(aimed)}`)], { timeout: 15_000 })
    await expect(alert(page)).toHaveCount(0)
  }, { width: 720, height: 1280 })
})

test('going back, or reloading, does not lose a scan that is not saved', async ({ page, context }) => {
  const [closed, first, second] = printLabels(3)
  putIn(closed, 'A14')
  await signInAs(context, 'editor')
  await page.goto('/')
  await openFromMenu(page)
  await chooseRack(page, 'A14')
  await type(page, closed)
  await alert(page).getByRole('button', { name: 'Entendido' }).click()

  await page.route('**/api/pieces/in', (route) => route.abort())
  await type(page, first)
  await expect(scans(page).first()).toHaveText(/No guardado/)
  await page.goBack()
  await expect(page).toHaveURL(/3100\/$/)
  await openFromMenu(page)
  await expect(scans(page).first()).toContainText(no(first))
  await expect(scans(page).first()).toContainText('No guardado')
  await expect(alert(page), 'an alert that was closed').toHaveCount(0)

  await chooseRack(page, 'B35')
  await type(page, second)
  await expect(scans(page).first()).toHaveText(/No guardado/)
  page.once('dialog', (question) => question.accept())
  await page.reload()
  await expect(scans(page)).toHaveText([new RegExp(no(second)), new RegExp(no(first))])
  await page.unroute('**/api/pieces/in')
  await expect(scans(page)).toHaveText([/✓.*en B35/, /✓.*en A14/], { timeout: 15_000 })
  expect([history(first), history(second)]).toEqual(['printed,scanned_in', 'printed,scanned_in'])
})

test('coming back to the list does not repeat the sounds of earlier scans', async ({ page, context }) => {
  const ids = printLabels(2)
  await context.addInitScript(() => {
    const create = AudioContext.prototype.createOscillator
    Object.assign(window, { tones: 0 })
    AudioContext.prototype.createOscillator = function () {
      (window as unknown as { tones: number }).tones++
      return create.call(this)
    }
  })
  const tones = () => page.evaluate(() => (window as unknown as { tones: number }).tones)
  await signInAs(context, 'editor')
  await page.goto('/')
  await openFromMenu(page)
  await chooseRack(page, 'A14')
  for (const id of ids) await type(page, id)
  await expect(scans(page)).toHaveText([/✓/, /✓/])
  expect(await tones()).toBe(2)
  await page.goBack()
  await openFromMenu(page)
  await expect(scans(page)).toHaveText([/✓/, /✓/])
  await page.waitForTimeout(500)
  expect(await tones()).toBe(2)
})

test('signing out with unsaved scans asks first, and nobody else gets them', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/escanear')
  await chooseRack(page, 'A14')
  await page.route('**/api/pieces/in', (route) => route.abort())
  await type(page, id)
  await expect(scans(page)).toHaveText([/No guardado/])

  const signOut = async () => {
    await page.getByRole('button', { name: 'User menu' }).click()
    await page.getByRole('button', { name: 'Sign Out' }).click()
  }
  page.once('dialog', (question) => question.dismiss())
  await signOut()
  await expect(page).toHaveURL(/\/escanear$/)
  await page.getByRole('button', { name: 'User menu' }).click() // closes it
  page.once('dialog', (question) => question.accept())
  await signOut()
  await expect(page).toHaveURL(/\/login/)

  await page.unroute('**/api/pieces/in')
  await signInAs(context, 'admin')
  await page.goto('/escanear')
  await expect(page.getByLabel('Rack', { exact: true })).toBeVisible()
  await expect(scans(page)).toHaveCount(0)
  expect(state(id)).toBe('printed')

  await signInAs(context, 'editor')
  await page.goto('/escanear')
  await expect(scans(page)).toHaveText([/✓.*en A14/])
  expect(sql(`SELECT actor FROM public.stock_piece_events WHERE piece_id = ${id} AND action = 'scanned_in'`))
    .toBe('editor@example.test')
})

test('a piece moved to another rack is still one piece', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/escanear')
  await chooseRack(page, 'A14')
  await type(page, id)
  await expect(page.getByText('1 pieza guardada')).toBeVisible()
  await page.getByRole('button', { name: 'Cambiar', exact: true }).click()
  await chooseRack(page, 'B35')
  await type(page, id)
  await alert(page).getByRole('button', { name: 'Mover a B35' }).click()
  await expect(scans(page).first()).toHaveText(/movida a B35/)
  await expect(page.getByText('1 pieza guardada')).toBeVisible()
})

test('the camera starts again when the person returns, even if it looks alive', async () => {
  await launchWithCamera([[null, 5]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    const camera = () => page.evaluate(() => {
      const video = document.querySelector('video')
      const stream = video?.srcObject as MediaStream | null
      return stream && { id: stream.id, state: video!.currentTime > 0 && stream.getVideoTracks()[0].readyState }
    })
    await expect.poll(async () => (await camera())?.state).toBe('live')
    const before = await camera()
    // An iPhone can come back with the track "live" and the picture frozen.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect.poll(async () => (await camera())?.id).not.toBe(before!.id)
    await expect.poll(async () => (await camera())?.state).toBe('live')
  })
})

test('the camera comes back after the phone was locked', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[pieceUrl(id), 2], [null, 2.5]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(scans(page)).toHaveCount(1)
    await page.evaluate(() => {
      const stream = document.querySelector('video')!.srcObject as MediaStream
      stream.getTracks().forEach((track) => track.stop())
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect.poll(() => page.evaluate(() =>
      (document.querySelector('video')!.srcObject as MediaStream).getVideoTracks()[0].readyState)).toBe('live')
    await expect(scans(page).last()).toContainText(no(id))
    await expect(alert(page)).toContainText('ya está en A14', { timeout: 15_000 })
  })
})

test('without camera access there are instructions, and typing still works', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await startScanning(page)
  await expect(page.getByText('No se pudo usar la cámara')).toBeVisible()
  await page.getByLabel('Número de la etiqueta').fill(formatPieceNumber(id))
  await page.getByRole('button', { name: 'Agregar' }).click()
  await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(id)}`)])

  await page.getByLabel('Número de la etiqueta').fill('RQ00003GT')
  await page.getByRole('button', { name: 'Agregar' }).click()
  await expect(page.getByText('Escribe solo el número, por ejemplo 000123')).toBeVisible()
})

test('roles without the permission cannot scan', async ({ page, context }) => {
  for (const role of ['viewer', 'quality_assurance'] as const) {
    await signInAs(context, role)
    await page.goto('/escanear')
    await expect(page.getByText('Tu cuenta no puede escanear piezas.')).toBeVisible()
    await expect(page.getByRole('button')).not.toContainText(['Usar este rack'])
    await page.getByRole('button', { name: 'User menu' }).click()
    await expect(page.getByRole('link', { name: 'Escanear piezas' })).toHaveCount(0)
  }
})

test('the list counts pieces per product and rack, next to the typed list', async ({ page, context }) => {
  await signInAs(context, 'viewer')
  await page.goto('/lista-inventario')
  await expect(page.getByRole('cell', { name: 'RS00170GT' })).toBeVisible()
  await page.getByRole('tab', { name: 'Piezas con QR' }).click()
  await expect(page.getByText('Todavía no hay piezas escaneadas.')).toBeVisible()

  const ids = printLabels(4)
  putIn(ids[0], 'A14')
  putIn(ids[1], 'A14')
  putIn(ids[2], 'B35')
  await page.goto('/lista-inventario')
  const rows = page.getByRole('tabpanel').getByRole('row')
  await expect(rows.nth(1)).toHaveText(/RQ00003GT\s*A14\s*2/)
  await expect(rows.nth(2)).toHaveText(/RQ00003GT\s*B35\s*1/)
  await expect(page.getByText('3 piezas en racks')).toBeVisible()
  await page.getByRole('tab', { name: 'Conteo manual' }).click()
  await expect(page.getByRole('cell', { name: 'RS00170GT' })).toBeVisible()
})

test('the rack field suggests the racks already in use', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn(id, 'A14')
  await signInAs(context, 'editor')
  await page.goto('/')
  await page.getByRole('button', { name: 'User menu' }).click()
  await page.getByRole('link', { name: 'Escanear piezas' }).click()
  await page.getByRole('button', { name: 'A14', exact: true }).click()
  await expect(page.getByText('Rack: A14')).toBeVisible()
  await page.getByRole('button', { name: 'Cambiar', exact: true }).click()
  // From the typed list, where it was written "b35".
  await expect(page.getByRole('button', { name: 'B35' })).toBeVisible()
})
