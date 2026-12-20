// Preloaded (NODE_OPTIONS=--import) into the app server and the isolation
// test while they talk to a customer environment: every TCP connection that
// leaves this computer is refused and written to $STOCK_NET_GUARD_LOG. It sees
// what Node.js code does (route handlers, Supabase clients, fetch); it cannot
// see native code such as Turbopack's own downloads.
import fs from 'node:fs'
import net from 'node:net'

const log = process.env.STOCK_NET_GUARD_LOG
if (!log) throw new Error('net-guard: set STOCK_NET_GUARD_LOG')

const loopback = (host) =>
  host === undefined || host === null || host === '' || host === 'localhost' || host === '::1' ||
  /^127\./.test(host) || /^::ffff:127\./.test(host)

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function guardedConnect(...args) {
  // net.connect passes [options, callback] as one normalized array.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  let host
  let port
  if (first !== null && typeof first === 'object') {
    if (first.path) return connect.apply(this, args) // a Unix socket
    host = first.host
    port = first.port
  } else {
    port = first
    host = typeof args[1] === 'string' ? args[1] : undefined
  }
  if (loopback(host)) return connect.apply(this, args)
  fs.appendFileSync(log, `pid=${process.pid} blocked ${host}:${port}\n`)
  process.nextTick(() => this.destroy(new Error(`net-guard: blocked ${host}:${port}`)))
  return this
}
fs.appendFileSync(log, `pid=${process.pid} guard active\n`)
