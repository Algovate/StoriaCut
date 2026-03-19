import { session } from 'electron'
import { isDev } from './config'

const LOCAL_CONNECT_SRC =
  "connect-src 'self' http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*"
const RESTRICTED_IMG_SRC = "img-src 'self' data: blob: file:"
const RESTRICTED_MEDIA_SRC = "media-src 'self' blob: file:"

// Enforce Content Security Policy via response headers (tamper-proof from renderer)
export function setupCSP(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = isDev
      ? [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com",
          LOCAL_CONNECT_SRC,
          RESTRICTED_IMG_SRC,
          RESTRICTED_MEDIA_SRC,
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ].join('; ')
      : [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com",
          LOCAL_CONNECT_SRC,
          RESTRICTED_IMG_SRC,
          RESTRICTED_MEDIA_SRC,
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ].join('; ')

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    })
  })
}
