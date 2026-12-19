import qrcode from 'qrcode-generator'

/** Where a scanned code leads: the CleanVIT app's claim page (the code stays after # so it isn't sent in web logs). */
const APP_URL = ((import.meta.env.VITE_APP_URL as string | undefined) ?? 'https://cleanvit-real.vercel.app').replace(/\/$/, '')

export const claimUrl = (code: string) => `${APP_URL}/claim#c=${code}`

export function qrSvg(text: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
}

/** A PNG of one slip's QR with the student's details under it, for sending on WhatsApp/email. */
export async function slipPng(text: string, lines: string[]): Promise<Blob> {
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const cells = qr.getModuleCount()
  const scale = 10
  const pad = 40
  const size = cells * scale
  const canvas = document.createElement('canvas')
  canvas.width = size + pad * 2
  canvas.height = size + pad * 2 + lines.length * 38 + 10
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#000'
  for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) if (qr.isDark(r, c)) ctx.fillRect(pad + c * scale, pad + r * scale, scale, scale)
  ctx.textAlign = 'center'
  lines.forEach((l, i) => {
    ctx.font = i === 0 ? 'bold 30px system-ui, sans-serif' : '26px system-ui, sans-serif'
    ctx.fillStyle = i === 0 ? '#231a16' : '#6f625c'
    ctx.fillText(l, canvas.width / 2, size + pad * 2 + 24 + i * 38)
  })
  return new Promise((ok) => canvas.toBlob((b) => ok(b!), 'image/png'))
}
