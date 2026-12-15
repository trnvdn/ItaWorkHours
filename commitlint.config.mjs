// Rules for commits that land on master. release-please reads them to choose the version and write CHANGELOG.md.
// The description of feat, fix and perf commits goes to the Ukrainian changelog as is, so it must be Ukrainian.
const visibleTypes = ['feat', 'fix', 'perf'];

export default {
  extends: ['@commitlint/config-conventional'],
  plugins: [
    {
      rules: {
        'subject-ukrainian': parsed => [
          !visibleTypes.includes(parsed.type) || /\p{Script=Cyrillic}/u.test(parsed.subject ?? ''),
          `опис коміту типу ${visibleTypes.join(', ')} потрапляє в CHANGELOG.md і має бути українською`,
        ],
      },
    },
  ],
  rules: {
    'type-enum': [2, 'always', ['feat', 'fix', 'perf', 'revert', 'docs', 'style', 'refactor', 'test', 'build', 'ci', 'chore']],
    'scope-case': [2, 'always', 'lower-case'],
    'subject-full-stop': [2, 'never', '.'],
    'subject-ukrainian': [2, 'always'],
    'header-max-length': [2, 'always', 100],
    // Bodies are written in Ukrainian or English and may contain long lines or URLs.
    'body-max-line-length': [0],
    'footer-max-line-length': [0],
  },
};
