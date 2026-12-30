import { createRequire } from 'node:module';

// Both src/main and dist/main sit two levels below the application manifest.
export const appVersion: string = createRequire(import.meta.url)('../../package.json').version;
