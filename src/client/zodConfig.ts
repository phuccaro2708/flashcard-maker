import { z } from 'zod'

// zod compiles schemas with `new Function`, which the Content-Security-Policy blocks. It reads this setting when a
// schema is created, so main.tsx imports this file before anything that defines one.
z.config({ jitless: true })
