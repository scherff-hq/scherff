import { scherffHome } from '../src/config/home'
import { headerJson } from '../src/toolkit/credential'

try {
  process.stdout.write(headerJson(scherffHome()))
} catch (e) {
  process.stderr.write(`toolkit-header: ${e instanceof Error ? e.message : String(e)}\n`)
  process.exit(1)
}
