import { createApp } from './app'
import type { Env } from './env'
import { googleKeys } from './google'

const app = createApp({ googleKeys })

export default { fetch: app.fetch } satisfies ExportedHandler<Env>
