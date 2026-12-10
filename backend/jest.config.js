/**
 * Three projects:
 *  - unit:        no database, no network. `npm run test:unit`
 *  - safety:      emotional-safety phrase corpus and layer tests: no database, no network (a fake
 *                 classifier stands in for the model). `npm run test:safety`
 *  - integration: real HTTP (supertest) against a real Postgres (pgvector) test
 *                 database. Needs TEST_DATABASE_URL (see tests/setup/testDatabase.ts
 *                 and docker-compose.test.yml). Fails loudly when the database is
 *                 unreachable; it never skips. `npm run test:integration`
 */
const baseProject = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: './',
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }]
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@types/(.*)$': '<rootDir>/src/types/$1',
    '^@errors/(.*)$': '<rootDir>/src/errors/$1',
    '^@constants/(.*)$': '<rootDir>/src/constants/$1',
    '^@utils/(.*)$': '<rootDir>/src/utils/$1',
    '^@services/(.*)$': '<rootDir>/src/services/$1',
    '^@database/(.*)$': '<rootDir>/src/database/$1',
    '^@routes/(.*)$': '<rootDir>/src/routes/$1',
    '^@middleware/(.*)$': '<rootDir>/src/middleware/$1',
    '^@controllers/(.*)$': '<rootDir>/src/controllers/$1'
  }
};

module.exports = {
  projects: [
    {
      ...baseProject,
      displayName: 'unit',
      testMatch: [
        '<rootDir>/tests/unit/**/*.test.{ts,js}',
        '<rootDir>/src/**/__tests__/**/*.test.ts'
      ]
    },
    {
      ...baseProject,
      displayName: 'safety',
      testMatch: ['<rootDir>/tests/safety/**/*.test.ts']
    },
    {
      ...baseProject,
      displayName: 'integration',
      testMatch: ['<rootDir>/tests/integration/**/*.test.ts'],
      globalSetup: '<rootDir>/tests/setup/globalSetup.ts',
      setupFiles: ['<rootDir>/tests/setup/env.ts']
    }
  ],
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/__tests__/**',
    '!src/index.ts',
    '!src/**/index.ts',
    '!src/database/migrations/**',
    '!src/scripts/**'
  ],
  coveragePathIgnorePatterns: ['/node_modules/', '/dist/'],
  coverageReporters: ['text', 'text-summary', 'html', 'json-summary'],
  // Ratchet: measured 2026-12-08 at 72% lines/statements, 72% functions, 54% branches.
  // Raise these as coverage grows; never lower them to make a build pass.
  coverageThreshold: {
    global: { statements: 68, lines: 68, functions: 68, branches: 50 }
  },
  testTimeout: 30000,
  verbose: true
};
