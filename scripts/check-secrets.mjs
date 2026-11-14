import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import dotenv from 'dotenv';
// Compare tracked files to the local secret in memory. Never print the value.
const env = dotenv.parse(readFileSync('.env.local'));
const secrets = Object.entries(env)
  .filter(([name, value]) => /KEY|TOKEN|PASSWORD/.test(name) && value.length > 12)
  .map(([, value]) => value);
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
const forbidden = files.filter(
  (file) => file === '.env.local' || file.startsWith('.runtime/') || file.startsWith('.tools/')
);
const leaks = files.filter((file) => {
  const body = execFileSync('git', ['show', `:${file}`], { maxBuffer: 10 * 1024 * 1024 });
  return secrets.some((secret) => body.includes(Buffer.from(secret)));
});
if (forbidden.length || leaks.length) {
  console.error(JSON.stringify({ error: 'Secret check failed', files: [...forbidden, ...leaks] }));
  process.exit(1);
}
console.log(
  JSON.stringify({
    secretCheck: 'passed',
    trackedFiles: files.length,
    localSecretsChecked: secrets.length,
  })
);
