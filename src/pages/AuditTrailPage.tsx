import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, LoaderCircle, Search, ShieldCheck } from 'lucide-react';
import { apiGet } from '../lib/api';
import type { AuditEvent } from '../lib/api';

interface AuditResponse {
  events: AuditEvent[];
  total: number;
}

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}

export function AuditTrailPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiGet<AuditResponse>('/audit-trail?limit=100', controller.signal)
      .then((response) => {
        setEvents(response.events);
        setTotal(response.total);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setEvents([]);
          setTotal(0);
          setError(cause instanceof Error ? cause.message : 'Audit events could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const filteredEvents = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return events;
    return events.filter((event) => (
      `${event.actor} ${event.action} ${event.entityType} ${event.entityId} ${JSON.stringify(event.details)}`
        .toLowerCase()
        .includes(query)
    ));
  }, [events, search]);

  return (
    <div className="audit-workspace">
      <header className="audit-workspace-heading">
        <div>
          <p className="page-eyebrow">Operational provenance</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Audit trail</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#78847C]">
            Application events and their stored integrity hashes. This record is not a compliance certification or a validated Part 11 system.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-[#78847C]">
          <ShieldCheck size={16} className="text-[#64816C]" />
          {loading ? '—' : `${total.toLocaleString()} recorded events`}
        </div>
      </header>

      <section className="audit-filter">
        <label className="block w-full max-w-xl">
          <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Filter displayed events</span>
          <span className="relative block">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#78847C]" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Actor, action, entity or event detail"
              className="h-10 w-full border border-[#E6E5DE] bg-[#F7F5EF] pl-9 pr-3 text-xs outline-none focus:border-[#64816C]"
            />
          </span>
        </label>
        <p className="text-[10px] text-[#78847C]">Showing up to 100 most recent events</p>
      </section>

      {error && <div role="alert" className="border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">{error}</div>}

      <section className="audit-event-ledger">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-[#78847C]">
            <LoaderCircle size={15} className="animate-spin" /> Loading audit events…
          </div>
        ) : filteredEvents.length ? (
          <div className="divide-y divide-[#E6E5DE]">
            {filteredEvents.map((event) => (
              <article key={event.id} className="audit-event-row">
                <div className="audit-event-time">
                  <p className="text-xs font-semibold text-[#244638]">{event.action.replaceAll('_', ' ')}</p>
                  <p className="mt-1 text-[10px] text-[#78847C]">{formatTime(event.timestamp)}</p>
                </div>
                <div className="audit-event-content">
                  <p className="text-xs text-[#26332C]">{event.actor} · {event.role}</p>
                  <p className="mt-1 break-words font-mono text-[10px] text-[#78847C]">
                    {event.entityType} · {event.entityId}
                  </p>
                  <details className="mt-2">
                    <summary className="w-fit cursor-pointer text-[10px] font-semibold text-[#64816C]">Event details</summary>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words bg-[#F7F5EF] p-3 font-mono text-[9px] leading-4 text-[#52675A]">
                      {JSON.stringify(event.details, null, 2)}
                    </pre>
                  </details>
                </div>
                <div className="audit-event-integrity">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#78847C]">SHA-256 event hash</p>
                  <p className="mt-1 break-all font-mono text-[9px] leading-4 text-[#52675A]">{event.hash || 'Not recorded'}</p>
                  <span className="mt-2 inline-flex items-center gap-1 text-[9px] text-[#78847C]">
                    <ArrowUpRight size={10} /> Integrity hash stored; no certification implied
                  </span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-[#244638]">{error ? 'Audit events are unavailable.' : 'No audit events match this filter.'}</p>
            {!error && <p className="mt-2 text-xs text-[#78847C]">Events will appear after a source retrieval, import, or review action.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
