/**
 * Back-compat shim → upload-media.ts with --target=r2
 * Prefer: `npm run media:upload -- --target=r2`
 */
if (!process.argv.slice(2).some((arg) => arg === '--target' || arg.startsWith('--target='))) {
  process.argv.splice(2, 0, '--target=r2');
}

await import('./upload-media.ts');
