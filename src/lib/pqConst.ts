/** Misure di ML-KEM-768 (FIPS 203), a parte per chi le controlla senza caricare la libreria (es. l'SDK). */
export const KEM_PK_BYTES = 1184
export const KEM_CT_BYTES = 1088

export const isB64Len = (s: unknown, bytes: number): s is string =>
  typeof s === 'string' && s.length === Math.ceil(bytes / 3) * 4 && /^[A-Za-z0-9+/]+=*$/.test(s)
