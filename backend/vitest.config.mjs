import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        // The tests share one local MongoDB (test_digitaltrainingcompanion) and some of them empty whole
        // collections when they finish: files must run one after the other, not in parallel.
        fileParallelism: false,
    },
});
