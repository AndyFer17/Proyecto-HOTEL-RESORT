import { migrateFiles } from '../../shared/database.js';
export function migrate(db) {
  return migrateFiles(db, new URL('../migrations/', import.meta.url));
}
