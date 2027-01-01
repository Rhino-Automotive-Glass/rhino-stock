import { expect, test, type Page } from '@playwright/test'
import { formatPieceNumber } from '../../src/app/lib/pieces/labels.ts'
import { OTHER_PRODUCT, PRODUCT, asRole, printLabels, sql } from '../api/fixtures.ts'
import { APP, PRODUCT_NAME, at, labelOf } from '../api/session.ts'
import { chooseRack, listen, rackPicker, signInAs } from './helpers.ts'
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

async function type(page: Page, id: number) {
  await page.getByLabel('Número de la etiqueta').fill(formatPieceNumber(id))
  await page.getByRole('button', { name: 'Agregar' }).click()
}

const answer = (page: Page, text: 'Sí' | 'No') =>
  alert(page).getByRole('button', { name: text, exact: true }).click()

async function add(page: Page, id: number) {
  await type(page, id)
  await answer(page, 'Sí')
}

const openFromBar = (page: Page) =>
  page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Racks' }).click()

async function startScanning(page: Page, rack = 'A14') {
  await page.goto('/')
  await chooseRack(page, rack)
  await page.getByRole('button', { name: 'Empezar a escanear' }).click()
}

test.beforeEach(() => { sql('TRUNCATE public.stock_pieces, public.stock_piece_events') })

test('a scanned label makes a sound and asks, and is added only after "Sí"', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[labelOf(id), 3]], async (context) => {
    const pitches = await listen(context)
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)

    await expect(alert(page)).toContainText(`¿Agregar ${PRODUCT.code} ${no(id)} al rack A14?`)
    const scanned = await pitches(page)
    expect(scanned.length).toBeGreaterThan(0)
    await page.waitForTimeout(2500)
    expect(await pitches(page), 'one sound, however long the label stays in view').toEqual(scanned)
    await expect(scans(page)).toHaveCount(0)
    expect(history(id)).toBe('printed')

    await answer(page, 'Sí')
    await expect(alert(page)).toHaveCount(0)
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(id)}.*A14`)])
    expect(state(id)).toBe('in_rack@A14')
    const saved = (await pitches(page)).slice(scanned.length)
    expect(saved.length).toBeGreaterThan(0)
    expect(saved, 'saved sounds different from scanned').not.toEqual(scanned)
  })
})

test('"No" adds nothing, and asks again only when the label is shown again', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[labelOf(id), 5], [null, 4]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(alert(page)).toContainText('¿Agregar')
    await answer(page, 'No')
    await page.waitForTimeout(1000)
    await expect(alert(page)).toHaveCount(0)
    await expect(scans(page)).toHaveCount(0)
    expect(history(id)).toBe('printed')
    await expect(alert(page)).toContainText(`¿Agregar ${PRODUCT.code} ${no(id)}`, { timeout: 15_000 })
  })
})

test('two labels in the white frame are asked one at a time', async () => {
  const [left, right] = printLabels(2)
  await launchWithCamera([
    [[{ text: labelOf(left), x: 0.3, y: 0.5 }, { text: labelOf(right), x: 0.7, y: 0.5 }], 3],
  ], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await expect(alert(page)).toHaveCount(1)
    const isLeftFirst = (await alert(page).textContent())!.includes(no(left))
    const [first, second] = isLeftFirst ? [left, right] : [right, left]
    await answer(page, 'No')
    await expect(alert(page)).toContainText(no(second))
    await answer(page, 'Sí')
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(second)}`)])
    expect([state(first), state(second)]).toEqual(['printed', 'in_rack@A14'])
  }, { width: 640, height: 480 })
})

test('a piece that is already in stock is never offered as new', async ({ page, context }) => {
  const [id] = printLabels(1)
  putIn(id, 'A14')
  await signInAs(context, 'editor')
  await page.goto('/')
  await chooseRack(page, 'A14')
  const titles: string[] = []
  await page.exposeFunction('sawDialog', (title: string) => titles.push(title))
  await page.evaluate(() => {
    new MutationObserver(() => {
      const title = document.querySelector('[role=alertdialog] h3')?.textContent
      if (title) (window as unknown as { sawDialog: (title: string) => void }).sawDialog(title)
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await type(page, id)
  await expect(alert(page)).toContainText(`${no(id)} ya está en A14`)
  expect(titles.filter((title) => title.includes('¿Agregar'))).toEqual([])
})

test('without connection it still asks, and a piece already accepted is not asked twice', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/')
  await chooseRack(page, 'A14')
  await page.route('**/api/pieces/**', (route) => route.abort())
  await type(page, id)
  await expect(alert(page)).toContainText(`¿Agregar ${no(id)} al rack A14?`)
  await answer(page, 'Sí')
  await expect(scans(page)).toHaveText([/No guardado.*Sin conexión/])

  // A "No" here would be a lie: the first answer is still being saved.
  await type(page, id)
  await page.waitForTimeout(500)
  await expect(alert(page)).toHaveCount(0)
  await expect(scans(page)).toHaveCount(1)
  await page.unroute('**/api/pieces/**')
  await expect(scans(page)).toHaveText([/✓.*en A14/], { timeout: 15_000 })
  expect(history(id)).toBe('printed,scanned_in')
})

test('a warning that arrives late waits behind the open question', async ({ page, context }) => {
  const [first, second] = printLabels(2)
  await signInAs(context, 'editor')
  await page.goto('/')
  await chooseRack(page, 'A14')
  let answerFirst = () => {}
  const isHeld = new Promise<void>((resolve) => { answerFirst = resolve })
  await page.route('**/api/pieces/in', async (route) => { await isHeld; await route.continue() }, { times: 1 })
  await add(page, first)
  putIn(first, 'B35') // another phone is faster
  await type(page, second)
  await expect(alert(page)).toContainText(`¿Agregar ${PRODUCT.code} ${no(second)}`)

  answerFirst()
  await expect(scans(page)).toHaveText([/ya está en B35/])
  await expect(alert(page)).toContainText(`¿Agregar ${PRODUCT.code} ${no(second)}`)
  await answer(page, 'No')
  await expect(alert(page)).toContainText(`${no(first)} ya está en B35`)
  expect([state(first), state(second)]).toEqual(['in_rack@B35', 'printed'])
})

test('on a very slow connection the question comes without the product', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/')
  await chooseRack(page, 'A14')
  await page.route(`**/api/pieces/${id}`, () => {}) // never answered
  await type(page, id)
  await expect(page.getByText(`Buscando ${no(id)}…`)).toBeVisible()
  await expect(alert(page)).toContainText(`¿Agregar ${no(id)} al rack A14?`)
  await answer(page, 'Sí')
  await expect(scans(page)).toHaveText([/✓.*en A14/])
})

test('an iPhone on silent is asked to play the sounds anyway', async () => {
  await launchWithCamera([[null, 5]], async (context) => {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' } })
    })
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    expect(await page.evaluate(() => (navigator as unknown as { audioSession: { type: string } }).audioSession.type))
      .toBe('playback')
  })
})

test('a label held in view is added once, and everything comes from this app', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[labelOf(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await startScanning(page)
    await answer(page, 'Sí')

    await expect(scans(page)).toHaveText([new RegExp(`✓.*${PRODUCT.code}.*${no(id)}.*A14`)])
    await page.waitForTimeout(3000)
    await expect(scans(page)).toHaveCount(1)
    await expect(alert(page)).toHaveCount(0)
    expect(history(id)).toBe('printed,scanned_in')
    expect(state(id)).toBe('in_rack@A14')

    expect(requests.filter((url) => url.includes('.wasm'))).toEqual([
      expect.stringMatching(new RegExp(`^${APP}/zxing_reader\\.wasm`)),
    ])
    expect(requests.filter((url) => !url.startsWith(APP) && !url.startsWith('blob:') && !url.startsWith('data:'))).toEqual([])
  })
})

test('the same piece scanned again raises an alert and is not counted twice', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[labelOf(id), 2], [null, 2.5]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await answer(page, 'Sí')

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
  await launchWithCamera([[labelOf(id), 3]], async (context) => {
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
  await launchWithCamera([[labelOf(id), 3]], async (context) => {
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
  await launchWithCamera([[labelOf(id), 3]], async (context) => {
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
    await expect(alert(page)).toContainText(`Este código no es una etiqueta de ${PRODUCT_NAME}`)
    await alert(page).getByRole('button', { name: 'Entendido' }).click()
    await expect(scans(page)).toHaveCount(0)

    await page.getByLabel('Número de la etiqueta').fill(String(cancelled))
    await page.getByRole('button', { name: 'Agregar' }).click()
    await expect(alert(page)).toContainText(`La etiqueta ${no(cancelled)} está cancelada`)
    await alert(page).getByRole('button', { name: 'Entendido' }).click()

    await add(page, 999999)
    await expect(alert(page)).toContainText('La etiqueta No. 999999 no existe')
  })
})

test('without connection a scan is never shown as saved, and is saved later', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[labelOf(id), 3]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await page.route('**/api/pieces/in', (route) => route.abort())
    await startScanning(page)
    await answer(page, 'Sí')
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
    await page.getByRole('link', { name: PRODUCT_NAME }).click()
    await expect(page).toHaveURL(at('/racks'))

    await page.unroute('**/api/pieces/in')
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(id)}`)], { timeout: 15_000 })
    expect(history(id)).toBe('printed,scanned_in')
  })
})

test('when the session ends the scan is not saved and the person is told', async () => {
  const [id] = printLabels(1)
  await launchWithCamera([[labelOf(id), 1], [null, 60]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await page.goto('/')
    await chooseRack(page, 'A14')
    await context.clearCookies()
    await add(page, id)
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
    await page.goto('/')
    await chooseRack(page, 'A14')
    await add(page, first)
    await page.getByRole('button', { name: 'Cambiar', exact: true }).click()
    await chooseRack(page, 'B 35')
    await add(page, second)
    await expect(scans(page)).toHaveText([/✓.*B 35/, /✓.*A14/])
    expect([state(first), state(second)]).toEqual(['in_rack@A14', 'in_rack@B 35'])
  })
})

test('only the label inside the white frame is scanned', async () => {
  const [aimed, neighbour] = printLabels(2)
  // An upright phone: the preview does not show the top of this picture.
  await launchWithCamera([
    [[{ text: labelOf(aimed), x: 0.5, y: 0.5 }, { text: labelOf(neighbour), x: 0.5, y: 0.12 }], 5],
    [null, 2],
    [labelOf(neighbour), 3],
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
    await answer(page, 'Sí')
    await expect(scans(page).last()).toHaveText(/✓/)
    expect(await page.evaluate(() => {
      const { videoWidth, videoHeight } = document.querySelector('video')!
      return videoHeight > videoWidth
    })).toBe(true)
    await page.waitForTimeout(1500)
    expect([state(aimed), state(neighbour)]).toEqual(['in_rack@A14', 'printed'])

    // Aimed at for the first time: a new piece, not a duplicate.
    await expect(alert(page)).toContainText(`¿Agregar ${PRODUCT.code} ${no(neighbour)}`, { timeout: 15_000 })
    await answer(page, 'Sí')
    await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(neighbour)}`), new RegExp(`✓.*${no(aimed)}`)])
    await expect(alert(page)).toHaveCount(0)
  }, { width: 720, height: 1280 })
})

test('going back, or reloading, does not lose a scan that is not saved', async ({ page, context }) => {
  const [closed, first, second] = printLabels(3)
  putIn(closed, 'A14')
  await signInAs(context, 'editor')
  await page.goto('/lista-inventario')
  await openFromBar(page)
  await chooseRack(page, 'A14')
  await type(page, closed)
  await alert(page).getByRole('button', { name: 'Entendido' }).click()

  await page.route('**/api/pieces/in', (route) => route.abort())
  await add(page, first)
  await expect(scans(page).first()).toHaveText(/No guardado/)
  await page.goBack()
  await expect(page).toHaveURL(/lista-inventario/)
  await openFromBar(page)
  await expect(scans(page).first()).toContainText(no(first))
  await expect(scans(page).first()).toContainText('No guardado')
  await expect(alert(page), 'an alert that was closed').toHaveCount(0)

  await chooseRack(page, 'B35')
  await add(page, second)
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
  const pitches = await listen(context)
  await signInAs(context, 'editor')
  await page.goto('/lista-inventario')
  await openFromBar(page)
  await chooseRack(page, 'A14')
  for (const id of ids) await add(page, id)
  await expect(scans(page)).toHaveText([/✓/, /✓/])
  const heard = await pitches(page)
  expect(heard.length).toBeGreaterThan(0)
  await page.goBack()
  await openFromBar(page)
  await expect(scans(page)).toHaveText([/✓/, /✓/])
  await page.waitForTimeout(500)
  expect(await pitches(page)).toEqual(heard)
})

test('signing out with unsaved scans asks first, and nobody else gets them', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/')
  await chooseRack(page, 'A14')
  await page.route('**/api/pieces/in', (route) => route.abort())
  await add(page, id)
  await expect(scans(page)).toHaveText([/No guardado/])

  const signOut = async () => {
    await page.getByRole('button', { name: 'Menú de usuario' }).click()
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  }
  page.once('dialog', (question) => question.dismiss())
  await signOut()
  await expect(page).toHaveURL(at('/racks'))
  await page.getByRole('button', { name: 'Menú de usuario' }).click() // closes it
  page.once('dialog', (question) => question.accept())
  await signOut()
  await expect(page).toHaveURL(/\/login/)

  await page.unroute('**/api/pieces/in')
  await signInAs(context, 'admin')
  await page.goto('/')
  await expect(rackPicker(page)).toBeVisible()
  await expect(scans(page)).toHaveCount(0)
  expect(state(id)).toBe('printed')

  await signInAs(context, 'editor')
  await page.goto('/')
  await expect(scans(page)).toHaveText([/✓.*en A14/])
  expect(sql(`SELECT actor FROM public.stock_piece_events WHERE piece_id = ${id} AND action = 'scanned_in'`))
    .toBe('editor@example.test')
})

test('a piece moved to another rack is still one piece', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/')
  await chooseRack(page, 'A14')
  await add(page, id)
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
  await launchWithCamera([[labelOf(id), 2], [null, 2.5]], async (context) => {
    await signInAs(context, 'editor')
    const page = await context.newPage()
    await startScanning(page)
    await answer(page, 'Sí')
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
  await add(page, id)
  await expect(scans(page)).toHaveText([new RegExp(`✓.*${no(id)}`)])

  await page.getByLabel('Número de la etiqueta').fill('RQ00003GT')
  await page.getByRole('button', { name: 'Agregar' }).click()
  await expect(page.getByText('Escribe solo el número, por ejemplo 000123')).toBeVisible()
})

test('roles without the permission cannot scan', async ({ page, context }) => {
  for (const role of ['viewer', 'quality_assurance'] as const) {
    await signInAs(context, role)
    await page.goto('/racks')
    await expect(page.getByText('Tu cuenta no puede registrar piezas.')).toBeVisible()
    await expect(rackPicker(page)).toHaveCount(0)
    for (const path of ['/racks', '/lista-inventario']) {
      await page.goto(path)
      await expect(page.getByRole('link', { name: 'Inventario', exact: true }).first()).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Racks' })).toHaveCount(0)
    }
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
  await expect(page.getByRole('tabpanel').locator('dl > div').filter({ hasText: 'En racks' })).toHaveText('En racks3')
  const search = page.getByRole('searchbox', { name: 'Buscar producto, rack o persona' })
  await search.fill('rq000 b35')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText('B35')
  await expect(page.getByRole('tabpanel').locator('dl > div').filter({ hasText: 'En racks' })).toHaveText('En racks3')
  await search.fill('no-such-product')
  await expect(page.getByText('No hay coincidencias.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Limpiar', exact: true }).click()
  await expect(rows).toHaveCount(3)
  await page.getByRole('tab', { name: 'Piezas con QR' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Conteo manual' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('cell', { name: 'RS00170GT' })).toBeVisible()
  await page.getByRole('searchbox', { name: 'Buscar producto o ubicación' }).fill('no-such-product')
  await expect(page.getByText('No hay coincidencias.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Limpiar', exact: true }).click()
  await expect(page.getByRole('cell', { name: 'RS00170GT' })).toBeVisible()
})

async function correctTo(page: Page, code: string) {
  await alert(page).getByRole('button', { name: 'Es otro producto' }).click()
  await alert(page).getByLabel('Producto').fill(code.slice(0, 4))
  await page.getByRole('option', { name: new RegExp(code) }).click()
}

test.describe('a label printed for another product', () => {
  test.beforeEach(async ({ page, context }) => {
    await signInAs(context, 'editor')
    await page.goto('/')
    await chooseRack(page, 'A14')
  })

  test('is corrected and added while scanning it in', async ({ page }) => {
    const [id] = printLabels(1)
    await type(page, id)
    await expect(alert(page)).toContainText(`¿Agregar ${PRODUCT.code} ${no(id)} al rack A14?`)
    await correctTo(page, OTHER_PRODUCT.code)
    await expect(alert(page)).toContainText(`La etiqueta dice ${PRODUCT.code}`)
    await alert(page).getByRole('button', { name: 'Corregir y agregar a A14' }).click()

    await expect(alert(page)).toHaveCount(0)
    await expect(scans(page).first()).toHaveText(new RegExp(`✓ ${OTHER_PRODUCT.code} ${no(id)} en A14.*corregida`))
    await expect(scans(page).first().getByRole('button', { name: 'Reimprimir' })).toBeVisible()
    expect(state(id)).toBe('in_rack@A14')
    expect(history(id)).toBe('printed,corrected,scanned_in')
  })

  test('cancelling the correction adds nothing', async ({ page }) => {
    const [id] = printLabels(1)
    await type(page, id)
    await alert(page).getByRole('button', { name: 'Es otro producto' }).click()
    await alert(page).getByRole('button', { name: 'Cancelar', exact: true }).click()
    await expect(alert(page)).toHaveCount(0)
    await expect(scans(page)).toHaveCount(0)
    expect(state(id)).toBe('printed')
    expect(history(id)).toBe('printed')
  })

  test('can be corrected even when the product could not be looked up in time', async ({ page }) => {
    const [id] = printLabels(1)
    await page.route(new RegExp(`/api/pieces/${id}$`), async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 6000))
      await route.continue().catch(() => {})
    })
    await type(page, id)
    await expect(alert(page)).toContainText(`¿Agregar ${no(id)} al rack A14?`, { timeout: 10_000 })
    await correctTo(page, OTHER_PRODUCT.code)
    await alert(page).getByRole('button', { name: 'Corregir y agregar a A14' }).click()
    await expect(scans(page).first()).toHaveText(new RegExp(`✓ ${OTHER_PRODUCT.code} ${no(id)} en A14.*corregida`))
  })

  test('a refused correction says why, and adds nothing', async ({ page }) => {
    const [id] = printLabels(1)
    await page.route('**/api/labels/*/correct', (route) =>
      route.fulfill({ status: 409, json: { error: 'Esta etiqueta ya salió del stock o está cancelada, no se puede corregir' } }))
    await type(page, id)
    await correctTo(page, OTHER_PRODUCT.code)
    await alert(page).getByRole('button', { name: 'Corregir y agregar a A14' }).click()
    await expect(alert(page).getByRole('alert')).toHaveText('Esta etiqueta ya salió del stock o está cancelada, no se puede corregir')
    await expect(scans(page)).toHaveCount(0)
    expect(state(id)).toBe('printed')
  })
})


test('Entrada keeps a pending scan for its original user when another tab changes sessions', async ({ page, context }) => {
  const [id] = printLabels(1)
  await signInAs(context, 'editor')
  await page.goto('/racks?rack=A14')
  await page.route('**/api/pieces/in', (route) => route.abort(), { times: 1 })
  await add(page, id)
  await expect(scans(page)).toHaveText([/se reintentará solo/])
  await signInAs(context, 'admin')
  await expect(scans(page)).toHaveText([/Cambió la sesión/])
  expect(state(id)).toBe('printed')
  await signInAs(context, 'editor')
  await page.reload()
  await expect(scans(page)).toHaveText([/✓.*A14/])
  expect(history(id)).toBe('printed,scanned_in')
  expect(sql(`SELECT actor FROM public.stock_piece_events WHERE piece_id = ${id} AND action = 'scanned_in'`))
    .toBe('editor@example.test')
})
