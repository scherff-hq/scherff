import { fixupPluginRules } from '@eslint/compat'
import js from '@eslint/js'
import reactNativeConfig from '@react-native/eslint-config/flat'
import prettier from 'eslint-config-prettier'
import boundaries from 'eslint-plugin-boundaries'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'
import { defineConfig, globalIgnores } from 'eslint/config'
import type { Linter } from 'eslint'
import { join } from 'node:path'
import tseslint from 'typescript-eslint'
import { allowedImports } from './scripts/boundaries'

const packageNames = Object.keys(allowedImports)

const nativeFiles = ['**/*.native.{ts,tsx}']
const domFiles = ['packages/ui/src/**/*.tsx', 'packages/ui/web/**/*.{ts,tsx}', 'apps/desktop/src/**/*.{ts,tsx}']
const domExcludes = ['**/*.native.tsx']

const legacyPlugins = new Set(['react', 'jsx-a11y', 'react-native', 'eslint-comments', 'jest', 'ft-flow'])

const patched = (config: Linter.Config): Linter.Config => {
  if (config.plugins === undefined) return config
  const plugins = Object.fromEntries(
    Object.entries(config.plugins)
      .filter(([name]) => name !== '@typescript-eslint')
      .map(([name, plugin]) => [name, legacyPlugins.has(name) ? fixupPluginRules(plugin) : plugin]),
  )
  return { ...config, plugins }
}

const scoped = (configs: Linter.Config[], files: string[]): Linter.Config[] => configs.map((entry) => patched({ ...entry, files }))

export default defineConfig(
  globalIgnores(['**/node_modules/**', '**/dist/**', '**/target/**', '**/coverage/**', 'test/lint/fixtures/**', 'packages/ui/preview/**']),
  js.configs.recommended,
  ...scoped(reactNativeConfig, nativeFiles),
  { files: nativeFiles, rules: { 'no-void': ['error', { allowAsStatement: true }] } },
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  { files: ['**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  patched({ files: ['**/*.tsx'], ...react.configs.flat.recommended, settings: { react: { version: 'detect' } } }),
  patched({ files: ['**/*.tsx'], ...react.configs.flat['jsx-runtime'] }),
  patched({ files: domFiles, ignores: domExcludes, ...jsxA11y.flatConfigs.recommended }),
  { files: domFiles, ignores: domExcludes, rules: { 'jsx-a11y/no-autofocus': ['error', { ignoreNonDOM: true }] } },
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 15],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['packages/*/test/**/*.{ts,tsx}'],
    rules: { 'max-lines-per-function': 'off' },
  },
  {
    files: ['packages/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'import/resolver': { typescript: { project: join(import.meta.dirname, 'tsconfig.json') } },
      'boundaries/root-path': import.meta.dirname,
      'boundaries/elements': packageNames.map((name) => ({ type: name, pattern: `packages/${name}` })),
    },
    rules: {
      'boundaries/no-unknown-files': 'error',
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: packageNames.map((name) => ({
            from: { element: { type: name } },
            allow: { to: { element: { types: [name, ...allowedImports[name as keyof typeof allowedImports]] } } },
          })),
        },
      ],
    },
  },
  prettier,
)
