import { readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const [directory, mode] = process.argv.slice(2);
if (!directory || (mode && mode !== '--dry-run') || process.argv.length > 4) {
  throw new Error('Usage: node scripts/prune-backups.mjs BACKUP_DIRECTORY [--dry-run]');
}

const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
for (const entry of await readdir(directory, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const match = /^howuliking-(?:dev|prod)-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)\.tar\.age$/.exec(entry.name);
  if (!match) continue;

  const stamp = match[1].replace(/T(\d{2})-(\d{2})-(\d{2})Z$/, 'T$1:$2:$3Z');
  const created = Date.parse(stamp);
  if (!Number.isFinite(created) || new Date(created).toISOString() !== stamp.replace('Z', '.000Z')) continue;
  if (created > cutoff) continue;

  if (mode !== '--dry-run') await unlink(join(directory, entry.name));
  process.stdout.write(`${entry.name}\n`);
}
