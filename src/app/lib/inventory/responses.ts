import { NextResponse } from 'next/server'

// Messages here are shown to the user as they are.
export const unauthorized = () =>
  NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 })

export const forbidden = (message = 'No tienes permiso para realizar esta acción') =>
  NextResponse.json({ error: message }, { status: 403 })

export const notFound = () =>
  NextResponse.json({ error: 'El registro no existe' }, { status: 404 })

// Database errors go to the server log, never to the user.
export function databaseError(error: { code?: string; message: string }, message: string) {
  // insufficient_privilege: the database refused what the app allowed.
  if (error.code === '42501') return forbidden()

  console.error(message, error)
  return NextResponse.json({ error: message }, { status: 500 })
}
