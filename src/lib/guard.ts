/** Link del contatto fidato: ./#guard=<chiave segreta in base64url>.<nickname> */
export function parseGuardHash(hash: string): { sk: Uint8Array; nick: string } | null {
  const m = /^#guard=([A-Za-z0-9_-]{43})\.?(.*)$/.exec(hash)
  if (!m) return null
  try {
    const sk = Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/') + '='), (c) => c.charCodeAt(0))
    if (sk.length !== 32) return null
    return { sk, nick: decodeURIComponent(m[2] || '').slice(0, 30) }
  } catch {
    return null
  }
}

