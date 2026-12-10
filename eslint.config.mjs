import sharedConfig from './.shared/eslint.config.mjs'

export default [
  ...sharedConfig,
  { ignores: ['docs/_site/**', 'docs/demo-assets/**', '.shared/**'] },
]
