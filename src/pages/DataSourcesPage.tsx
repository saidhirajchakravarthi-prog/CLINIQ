import { useEffect, useState } from 'react';
import {
  BookOpen,
  Building2,
  ArrowUpRight,
  Check,
  CircleAlert,
  ClipboardList,
  Database,
  FileStack,
  FlaskConical,
  Clock3,
  LoaderCircle,
  Network,
  RefreshCw,
  RotateCw,
  ScanLine,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { DataSource, SyncHistoryRecord } from '../lib/api';

interface DataSourcesResponse {
  sources: DataSource[];
}

interface SyncHistoryResponse {
  history: SyncHistoryRecord[];
  total: number;
}

interface SyncResult {
  sourceRecordsReturned?: number;
  recordsRetrieved?: number;
  recordsSkipped?: number;
  collectionsSynced?: number;
  collectionsInserted?: number;
  collectionsUpdated?: number;
  seriesRetrieved?: number;
  seriesInserted?: number;
  seriesUpdated?: number;
}

const syncLinks: Record<string, string> = {
  clinicaltrials_gov: '/data-sources/clinicaltrials_gov/sync?pageSize=10&query=oncology',
  pubmed_ncbi: '/data-sources/pubmed_ncbi/sync?retmax=10&term=clinical%20trial%20oncology',
  tcia_imaging: '/data-sources/tcia_imaging/sync?limit=10&seriesLimit=10',
};

const sourceIcons: Record<string, LucideIcon> = {
  clinicaltrials_gov: FlaskConical,
  pubmed_ncbi: BookOpen,
  tcia_imaging: ScanLine,
  ctri_india: ClipboardList,
  authorized_clinical_site: Building2,
  fhir_r4_import: Network,
  edc_cdisc_engine: FileStack,
};

function displayTime(value: string | null) {
  if (!value) return 'Not yet retrieved';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Unknown' : parsed.toLocaleString();
}

function sourceGuidance(source: DataSource) {
  if (source.id === 'ctri_india') {
    return 'Public search is CAPTCHA-protected. Import an authorized structured registry export; live retrieval is not configured.';
  }
  if (source.id === 'authorized_clinical_site') {
    return 'Participant records require an approved clinical-site or sponsor gateway. No private data is connected.';
  }
  if (source.id === 'fhir_r4_import') {
    return 'FHIR R4 import requires authorized server-side access. Current validation is structural, not full profile validation.';
  }
  if (source.id === 'edc_cdisc_engine') {
    return 'No EDC or CDISC connector is configured. No submission or compliance metric is available.';
  }
  if (source.id === 'tcia_imaging') {
    return 'Collection and series metadata only. Diagnostic image rendering and licensing metadata are not connected.';
  }
  return 'Public source metadata is retained with source identifiers and retrieval provenance.';
}

function countsFrom(result: SyncResult) {
  const collections = result.collectionsSynced || 0;
  const series = result.seriesRetrieved || 0;
  const returned = result.sourceRecordsReturned
    ?? (result.collectionsSynced !== undefined ? collections + series : result.recordsRetrieved || 0);
  const inserted = result.collectionsInserted === undefined && result.seriesInserted === undefined
    ? result.recordsRetrieved || 0
    : (result.collectionsInserted || 0) + (result.seriesInserted || 0);
  const updated = (result.collectionsUpdated || 0) + (result.seriesUpdated || 0);
  const skipped = result.recordsSkipped || 0;
  return { returned, inserted, updated, skipped };
}

export function DataSourcesPage() {
  const [sources, setSources] = useState<DataSource[]>([]);
  const [history, setHistory] = useState<SyncHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      apiGet<DataSourcesResponse>('/data-sources', controller.signal),
      apiGet<SyncHistoryResponse>('/sync-history?limit=20', controller.signal),
    ])
      .then(([sourceResponse, historyResponse]) => {
        setSources(sourceResponse.sources);
        setHistory(historyResponse.history);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Integration status could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  async function syncSource(source: DataSource) {
    const endpoint = syncLinks[source.id];
    if (!endpoint) return;
    setSyncing(source.id);
    setError('');
    setMessage('');
    try {
      const result = await apiPost<SyncResult>(endpoint);
      const counts = countsFrom(result);
      setMessage(
        `${source.name}: ${counts.returned} source records returned · ${counts.inserted} new · ${counts.updated} refreshed · ${counts.skipped} skipped.`,
      );
      setLoading(true);
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `${source.name} synchronization failed.`);
      setLoading(true);
      setReload((value) => value + 1);
    } finally {
      setSyncing('');
    }
  }

  const connected = sources.filter((source) => source.status === 'Connected').length;
  const importRequired = sources.filter((source) => source.status === 'Import required').length;
  const notConfigured = sources.filter((source) => source.status === 'Not configured').length;

  return (
    <div className="source-control-page">
      <header className="source-control-heading">
        <div>
          <p className="page-eyebrow">Integration control center</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Data sources</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#78847C]">
            Connection and import status from the backend. A source is marked connected only after a successful retrieval.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setError(''); setLoading(true); setReload((value) => value + 1); }}
          disabled={loading}
          className="secondary-action"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh source status
        </button>
      </header>

      {error && (
        <div role="alert" className="flex items-center justify-between border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => { setError(''); setReload((value) => value + 1); }} className="font-semibold underline">Retry</button>
        </div>
      )}
      {message && <p role="status" className="border-l-2 border-[#64816C] bg-white px-4 py-3 text-xs text-[#244638]">{message}</p>}

      <section className="source-summary">
        <div className="bg-white px-4 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Connected</p>
          <p className="display-heading mt-1 text-3xl text-[#244638]">{loading ? '—' : connected}</p>
          <p className="mt-1 text-[10px] text-[#78847C]">Sources with successful retrieval state</p>
        </div>
        <div className="bg-white px-4 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Import required</p>
          <p className="display-heading mt-1 text-3xl text-[#244638]">{loading ? '—' : importRequired}</p>
          <p className="mt-1 text-[10px] text-[#78847C]">Manual or authorized data needed</p>
        </div>
        <div className="bg-white px-4 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Not configured</p>
          <p className="display-heading mt-1 text-3xl text-[#244638]">{loading ? '—' : notConfigured}</p>
          <p className="mt-1 text-[10px] text-[#78847C]">No connector currently available</p>
        </div>
      </section>

      <section className="source-directory">
        <div className="flex items-end justify-between border-b border-[#E6E5DE] px-4 py-4 sm:px-6">
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Source registry</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">Connection details</h2>
          </div>
          <span className="text-[10px] text-[#78847C]">Counts are backend-reported</span>
        </div>

        {loading ? (
          <p className="px-5 py-12 text-center text-sm text-[#78847C]">Retrieving source status…</p>
        ) : sources.length ? (
          <div className="divide-y divide-[#E6E5DE]">
            {sources.map((source, index) => {
              const canSync = Boolean(syncLinks[source.id]);
              const connectedState = source.status === 'Connected' || source.status === 'Imported';
              const SourceIcon = sourceIcons[source.id] || Database;
              return (
                <article key={source.id} className="source-directory-row">
                  <span className="source-row-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="source-row-icon" aria-hidden="true">
                    <SourceIcon size={18} strokeWidth={1.5} />
                  </div>
                  <div className="source-row-main">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#244638]">{source.name}</h3>
                      <span className={`source-status ${connectedState ? 'source-status-connected' : 'source-status-pending'}`}>
                        <span className="status-dot" />{source.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] uppercase tracking-wide text-[#78847C]">{source.type}</p>
                    <p className="mt-3 max-w-2xl text-xs leading-5 text-[#52675A]">{sourceGuidance(source)}</p>
                    {source.error_message && (
                      <p role="alert" className="mt-3 border-l-2 border-red-700 bg-red-50 px-3 py-2 text-[10px] leading-5 text-red-800">
                        Last source error: {source.error_message}
                      </p>
                    )}
                    {source.source_url && (
                      <a href={source.source_url} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-semibold text-[#244638] hover:underline">
                        Original source information <ArrowUpRight size={11} />
                      </a>
                    )}
                  </div>
                  <dl className="source-record-counts">
                    <div>
                      <dt className="text-[8px] font-semibold uppercase tracking-wide text-[#78847C]">Stored</dt>
                      <dd className="mt-1 font-mono text-xs text-[#26332C]">{source.records_retrieved.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt className="text-[8px] font-semibold uppercase tracking-wide text-[#78847C]">Validated</dt>
                      <dd className="mt-1 font-mono text-xs text-[#26332C]">{source.records_validated.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt className="text-[8px] font-semibold uppercase tracking-wide text-[#78847C]">Rejected</dt>
                      <dd className="mt-1 font-mono text-xs text-[#26332C]">{source.records_rejected.toLocaleString()}</dd>
                    </div>
                    <div className="col-span-3">
                      <dt className="text-[8px] font-semibold uppercase tracking-wide text-[#78847C]">Last success</dt>
                      <dd className="mt-1 text-[10px] text-[#26332C]">{displayTime(source.last_sync)}</dd>
                    </div>
                    <div className="col-span-3">
                      <dt className="text-[8px] font-semibold uppercase tracking-wide text-[#78847C]">Last attempt</dt>
                      <dd className="mt-1 text-[10px] text-[#26332C]">{displayTime(source.last_attempt)}</dd>
                    </div>
                  </dl>
                  {canSync ? (
                    <button
                      type="button"
                      onClick={() => syncSource(source)}
                      disabled={Boolean(syncing)}
                      className="inline-flex h-9 items-center justify-center gap-2 border border-[#244638] px-3 text-[10px] font-semibold text-[#244638] hover:bg-[#E6ECE5] disabled:opacity-50"
                    >
                      {syncing === source.id ? <LoaderCircle size={13} className="animate-spin" /> : <RotateCw size={13} />}
                      Sync small batch
                    </button>
                  ) : <span className="text-[10px] text-[#78847C]">No live sync</span>}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="px-5 py-12 text-center text-sm text-[#78847C]">No sources are configured.</p>
        )}
      </section>

      <section className="sync-history-workspace">
        <div className="flex items-center justify-between border-b border-[#E6E5DE] px-4 py-4 sm:px-6">
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Provenance ledger</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">Synchronization history</h2>
          </div>
          <Clock3 size={15} className="text-[#64816C]" />
        </div>
        {history.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left">
              <thead className="bg-[#F7F5EF] text-[9px] uppercase tracking-[0.12em] text-[#78847C]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Source / operation</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Started</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Result</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Retrieved</th>
                  <th scope="col" className="px-4 py-3 font-semibold">New / updated / skipped</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Source URL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E5DE]">
                {history.map((entry) => (
                  <tr key={entry.sync_id} className="align-top">
                    <td className="px-4 py-3 text-xs font-medium text-[#26332C]">{entry.source_id}<span className="mt-1 block text-[9px] font-normal text-[#78847C]">{entry.operation}</span></td>
                    <td className="whitespace-nowrap px-4 py-3 text-[10px] text-[#78847C]">{displayTime(entry.started_at)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 text-[9px] font-semibold uppercase ${entry.status === 'succeeded' ? 'text-[#244638]' : 'text-[#B94A48]'}`}>
                        {entry.status === 'succeeded' ? <Check size={12} /> : <CircleAlert size={12} />}
                        {entry.status}
                      </span>
                      {entry.error_message && <p className="mt-1 max-w-48 text-[9px] leading-4 text-red-700">{entry.error_message}</p>}
                    </td>
                    <td className="px-4 py-3 font-mono text-[10px] text-[#26332C]">{entry.records_retrieved.toLocaleString()}</td>
                    <td className="px-4 py-3 font-mono text-[10px] text-[#26332C]">
                      {entry.records_inserted} / {entry.records_updated} / {entry.records_skipped}
                    </td>
                    <td className="px-4 py-3">
                      {entry.source_url ? <a href={entry.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[9px] font-semibold text-[#244638] hover:underline">Source <ArrowUpRight size={10} /></a> : <span className="text-[9px] text-[#78847C]">Not recorded</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex items-center gap-3 px-5 py-8 text-sm text-[#78847C]">
            <Clock3 size={16} />{loading ? 'Loading retrieval history…' : 'No synchronization attempts have been recorded.'}
          </div>
        )}
      </section>
    </div>
  );
}
