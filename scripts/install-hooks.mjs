import { existsSync } from 'node:fs'
import husky from 'husky-hooks'

if (existsSync('.git')) {
  const message = husky()
  if (message) console.log(message)
}
