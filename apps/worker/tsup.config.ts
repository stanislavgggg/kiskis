import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  outDir: 'dist',
  noExternal: [/^@kiskis\//],
  external: ['@prisma/client', '.prisma/client', 'bullmq', 'ioredis'],
  clean: true,
});
