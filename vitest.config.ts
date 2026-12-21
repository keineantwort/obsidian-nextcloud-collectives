import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
export default defineConfig({
	resolve: {
		// 'obsidian' ships only type declarations; unit tests load a runtime stub instead.
		// Exact-match regex: a plain string key did not take effect for this bare specifier.
		alias: [{ find: /^obsidian$/, replacement: fileURLToPath(new URL('./tests/stubs/obsidian.ts', import.meta.url)) }],
	},
	test: {
		include: ['tests/unit/**/*.test.ts'],
		environment: 'node',
		setupFiles: ['tests/setup/domParser.ts'],
		coverage: {
			provider: 'v8',
			include: ['src/**'],
			// 'json-summary' writes coverage/coverage-summary.json: the exact per-file line counters that the
			// coverage gate compares (docs/architecture.md §13); the rest are the default reporters of vitest.
			reporter: ['text', 'html', 'clover', 'json', 'json-summary'],
			thresholds: {
				'src/sync/{plan*,scopePlan,decide,placement,locate,treeIndex}.ts': { lines: 90 },
				'src/mapping/**': { lines: 90 },
				'src/api/{http,errorDetail}.ts': { lines: 90 },
			},
		},
	},
});
