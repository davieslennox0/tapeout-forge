// Writes the rule tables as JSON for the Python puzzle generator. A test checks the file is current.
import { RULES } from '../src/rules.ts';

process.stdout.write(JSON.stringify(RULES.map((r) => ({ id: r.id, table: r.table })), null, 1) + '\n');
