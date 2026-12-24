import { assertIsolatedMonetizationTest } from './monetization-test-guard.js';

assertIsolatedMonetizationTest(process.env);
process.env.API_HOST = '127.0.0.1';
const { bootstrap } = await import('./main.js');
await bootstrap({ isolatedMonetizationTest: true });
