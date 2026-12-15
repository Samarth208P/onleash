import type { JournalEntry, TransactionJournal } from '@onleash/identity';
import { jsonValue, type Database } from './database.js';

export function postgresTransactionJournal(sql: Database): TransactionJournal {
  return {
    async withSenderLock(sender, action) {
      return sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`leash:11155111:${sender.toLowerCase()}`}, 0))`;
        return action({
          async find(operationId) {
            const [row] = await tx<
              { data: JournalEntry }[]
            >`SELECT data FROM chain_transactions WHERE operation_id = ${operationId}`;
            return row?.data;
          },
          async nextNonce(address) {
            const [row] =
              await tx`SELECT COALESCE(MAX(nonce) + 1, 0) AS next FROM chain_transactions WHERE sender = ${address.toLowerCase()} AND chain_id = 11155111`;
            const nonce = Number(row?.next);
            if (!Number.isSafeInteger(nonce)) throw new Error('Invalid reserved nonce');
            return nonce;
          },
          async save(entry) {
            await tx`INSERT INTO chain_transactions(operation_id, sender, chain_id, nonce, data) VALUES (${entry.operation_id}, ${entry.sender.toLowerCase()}, 11155111, ${entry.nonce}, ${tx.json(jsonValue(entry))})`;
          },
        });
      });
    },
  };
}
