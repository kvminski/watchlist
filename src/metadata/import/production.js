import { withTransaction } from '../persistence/transaction.js';
import { publishSeries } from './catalogue-writer.js';

export function productionExecutor(acquire, store, {
    transact = withTransaction,
    publish = publishSeries,
} = {}) {
    return async (task, admissionSignal) => {
        if (task.kind !== 'publish') return acquire(task, admissionSignal);
        admissionSignal?.throwIfAborted();
        const payload = store.publication(task);
        await transact(client => publish(client, payload));
        return { result: { published: true } };
    };
}
