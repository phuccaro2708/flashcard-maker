const base =
  'inline-flex min-h-11 items-center justify-center rounded-xl px-5 py-2 text-center font-bold disabled:opacity-50'
const link = 'inline-flex min-h-11 items-center px-3 font-bold underline underline-offset-4 disabled:opacity-50'

// A disabled primary button switches to a neutral color, because fading alone still looks clickable on dark.
export const primary = `${base} bg-primary text-on-primary disabled:bg-line disabled:text-muted`
export const secondary = `${base} border-2 border-line bg-surface text-ink`
export const dangerButton = `${base} border-2 border-danger bg-surface text-danger`
export const quiet =`${link} text-muted`
export const danger = `${link} text-danger`
export const field = 'w-full rounded-xl border-2 border-line bg-surface px-3 py-2 text-ink'
export const panel = 'rounded-[20px] border-2 border-line bg-surface p-4'
export const fileInput =
  'block w-full file:mr-3 file:min-h-11 file:rounded-xl file:border-2 file:border-solid file:border-line file:bg-surface file:px-4 file:font-bold file:text-ink'
