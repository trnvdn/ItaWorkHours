// Rules for commits that land on master. release-please reads them to choose the version and write CHANGELOG.md.
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'type-enum': [2, 'always', ['feat', 'fix', 'perf', 'revert', 'docs', 'style', 'refactor', 'test', 'build', 'ci', 'chore']],
    'scope-case': [2, 'always', 'lower-case'],
    'subject-full-stop': [2, 'never', '.'],
    'header-max-length': [2, 'always', 100],
    // Bodies are written in Ukrainian or English and may contain long lines or URLs.
    'body-max-line-length': [0],
    'footer-max-line-length': [0],
  },
};
