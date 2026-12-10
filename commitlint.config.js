// Conventional Commits, restricted to the types allowed in AGENTS.md.
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'type-enum': [
      2,
      'always',
      ['feat', 'fix', 'refactor', 'perf', 'test', 'docs', 'build', 'ci', 'chore'],
    ],
    'subject-max-length': [2, 'always', 72],
  },
};
