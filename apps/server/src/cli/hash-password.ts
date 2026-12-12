/* eslint-disable no-console */
/**
 * Prints a scrypt hash for ADMIN_PASSWORD_HASH.
 * The password is read from standard input (not from an argument) so that it does not end up in
 * the shell history or the process list:
 *
 *   pnpm admin:hash            # then type the password and press Enter
 *   printf '%s' "$PW" | pnpm admin:hash
 */
import { createInterface } from 'node:readline';
import { MIN_ADMIN_PASSWORD_LENGTH } from '../env';
import { hashPassword } from '../services/admin-auth';

async function readPassword(): Promise<string> {
  if (process.stdin.isTTY) process.stderr.write('Admin password: ');
  const rl = createInterface({ input: process.stdin, terminal: false });
  for await (const line of rl) {
    rl.close();
    return line;
  }
  return '';
}

const password = await readPassword();
if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
  console.error(`The password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters long.`);
  process.exit(1);
}
console.log(await hashPassword(password));
