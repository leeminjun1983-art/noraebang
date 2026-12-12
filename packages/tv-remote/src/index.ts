/**
 * `@gk/tv-remote` — M07 browser side of rooms: the connection that keeps itself alive, and the
 * position estimate for remotes. The QR code generator is a separate entry (`@gk/tv-remote/qr`)
 * so that only screens that show a code load it.
 */
export * from './connection';
