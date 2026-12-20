import { useEffect, useState } from 'react';
import { apiGet } from '../../lib/api';
import type { SyncHistoryRecord } from '../../lib/api';

interface SyncHistoryResponse {
  history: SyncHistoryRecord[];
}

export function ResearchActivityChart() {
  const [history, setHistory] = useState<SyncHistoryRecord[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiGet<SyncHistoryResponse>('/sync-history?limit=8', controller.signal)
      .then((response) => setHistory(response.history))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Sync history is unavailable.');
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <section className="glass-card p-6">
      <h2 className="text-base font-bold text-[#244638]">Source synchronization history</h2>
      <p className="mt-1 text-xs text-[#78847C]">Only recorded source retrieval and import attempts appear here.</p>
      <div className="mt-4 divide-y divide-[#E6E5DE]">
        {error ? <p className="py-4 text-sm text-red-700">{error}</p> : history.length ? history.map((entry) => (
          <div key={entry.sync_id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-[#26332C]">{entry.source_id} · {entry.operation}</p>
              <p className="text-xs text-[#78847C]">{new Date(entry.started_at).toLocaleString()}</p>
            </div>
            <p className="text-xs text-[#78847C]">
              {entry.status} · {entry.records_retrieved} retrieved · {entry.records_inserted} inserted · {entry.records_updated} refreshed
            </p>
          </div>
        )) : <p className="py-4 text-sm text-[#78847C]">No synchronization has been recorded.</p>}
      </div>
    </section>
  );
}
