const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    files: ['app/**/*.tsx', 'src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'JSXAttribute[name.name="style"] > JSXExpressionContainer > ObjectExpression',
        message: 'Use themedStyles for static styles and named styles for computed geometry.',
      }],
    },
  },
  {
    files: ['src/design-system/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        group: ['**/features/**', '@/state', '@/api', '@howuliking/api-client'],
        message: 'Pass data and callbacks into design system components.',
      }] }],
    },
  },
  { ignores: ['dist/*'] },
]);
