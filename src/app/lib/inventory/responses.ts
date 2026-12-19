import { NextResponse } from 'next/server'

// Messages here are shown to the user as they are.
export const unauthorized = () =>
  NextResponse.json({ error: 'Inicia sesión para continuar' }, { status: 401 })

export const forbidden = (message = 'No tienes permiso para realizar esta acción') =>
  NextResponse.json({ error: message }, { status: 403 })

export const notFound = (message = 'El registro no existe') =>
  NextResponse.json({ error: message }, { status: 404 })

export const badRequest = (message = 'Datos no válidos') =>
  NextResponse.json({ error: message }, { status: 400 })

export const conflict = (message: string) =>
  NextResponse.json({ error: message }, { status: 409 })

// A pending action belongs to the user who started it. The session can change
// in another tab before a retry. Never use the request's ID as authentication.
export const sessionChanged = () =>
  conflict('Cambió la sesión. Vuelve a iniciar sesión con tu cuenta y recarga la página.')

// Database errors go to the server log, never to the user. The stock functions
// refuse with a few known codes; `explain` gives those their own message.
export function databaseError(
  error: { code?: string; message: string },
  message: string,
  explain: { notFound?: string; conflict?: string; duplicate?: string; reference?: NextResponse } = {}
) {
  switch (error.code) {
    case '42501': // insufficient_privilege: the database refused what the app allowed
      return forbidden()
    case 'P0002': // no_data_found
      return notFound(explain.notFound)
    case '22023': // invalid_parameter_value
      return badRequest()
    case '55000': // object_not_in_prerequisite_state
      return conflict(explain.conflict ?? message)
    case '23505': // unique_violation
      if (explain.duplicate) return conflict(explain.duplicate)
      break
    case '23503': // foreign_key_violation
      if (explain.reference) return explain.reference
  }

  console.error(message, error)
  return NextResponse.json({ error: message }, { status: 500 })
}
