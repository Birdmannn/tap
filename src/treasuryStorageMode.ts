const mode = (import.meta.env.VITE_TREASURY_STORAGE ?? 'browser').trim().toLowerCase()
if (mode !== 'browser' && mode !== 'chain') throw new Error('VITE_TREASURY_STORAGE must be browser or chain.')
export const treasuryStorageMode = mode
