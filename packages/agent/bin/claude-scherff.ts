#!/usr/bin/env -S bun --no-env-file
import { runWrapper } from '../src/wrapper/run'

process.exit(await runWrapper(process.argv.slice(2), import.meta.path))
