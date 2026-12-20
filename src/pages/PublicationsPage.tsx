import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { PublicationRecord } from '../lib/api';

interface PublicationResponse {
  publications: PublicationRecord[];
  total: number;
  page: number;
  pageSize: number;
}

const pageSize = 10;

function shortDate(value: string | null) {
  return value || 'Publication date not reported';
}

export function PublicationsPage() {
  const [publications, setPublications] = useState<PublicationRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<PublicationRecord | null>(null);

  useEffect(() => {
    if (!selected) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setSelected(null);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [selected]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ limit: String(pageSize), page: String(page) });
    if (search) params.set('q', search);
    apiGet<PublicationResponse>(`/publications?${params}`, controller.signal)
      .then((response) => {
        setPublications(response.publications);
        setTotal(response.total);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setPublications([]);
          setTotal(0);
          setError(cause instanceof Error ? cause.message : 'PubMed citations could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, reload, search]);

  async function syncPubMed() {
    setSyncing(true);
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const result = await apiPost<{
        sourceRecordsReturned: number;
        recordsRetrieved: number;
        recordsSkipped: number;
      }>('/data-sources/pubmed_ncbi/sync?retmax=10&term=clinical%20trial%20oncology');
      setMessage(
        `NCBI returned ${result.sourceRecordsReturned}; ${result.recordsRetrieved} new citations stored and ${result.recordsSkipped} duplicates or invalid records skipped.`,
      );
      setPage(0);
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'PubMed synchronization failed.');
      setLoading(false);
    } finally {
      setSyncing(false);
    }
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError('');
    setPage(0);
    setSearch(searchDraft.trim());
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="literature-page">
      <header className="publication-masthead">
        <div>
          <p className="page-eyebrow">Literature desk · NCBI E-utilities</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Research publications</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#78847C]">
            Bibliographic records retrieved from PubMed. Abstracts and identifiers appear only when present in stored source metadata.
          </p>
        </div>
        <button
          type="button"
          onClick={syncPubMed}
          disabled={syncing}
          className="primary-action"
        >
          {syncing ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          Retrieve 10 citations
        </button>
      </header>

      <section className="literature-search">
        <form onSubmit={submitSearch} className="max-w-3xl">
          <label htmlFor="publication-search" className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">
            Search citations
          </label>
          <div className="flex">
            <div className="relative min-w-0 flex-1">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#78847C]" />
              <input
                id="publication-search"
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder="Title, author, journal, PMID, or DOI"
                className="h-10 w-full border border-r-0 border-[#E6E5DE] bg-[#F7F5EF] pl-9 pr-3 text-xs outline-none focus:border-[#64816C]"
              />
            </div>
            <button type="submit" className="h-10 bg-[#244638] px-4 text-xs font-semibold text-white hover:bg-[#1A3429]">Search</button>
          </div>
        </form>
        <div className="flex items-center justify-between gap-4 md:justify-end">
          <span className="font-mono text-xs text-[#78847C]">{loading ? '—' : `${total.toLocaleString()} citations`}</span>
          <span className="inline-flex items-center gap-2 text-[10px] text-[#78847C]"><BookOpen size={14} /> PubMed / NCBI</span>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => { setError(''); setLoading(true); setReload((value) => value + 1); }} className="font-semibold underline">Retry</button>
        </div>
      )}
      {message && <p role="status" className="border-l-2 border-[#64816C] bg-white px-4 py-3 text-xs text-[#244638]">{message}</p>}

      <section className="literature-results">
        <div className="flex items-center justify-between border-b border-[#E6E5DE] px-4 py-3 sm:px-6">
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Stored source records</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">Bibliography</h2>
          </div>
          <span className="text-[10px] text-[#78847C]">Sorted by retrieval time</span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-[#78847C]">
            <LoaderCircle size={16} className="animate-spin" /> Retrieving citation metadata…
          </div>
        ) : publications.length ? (
          <div className="literature-entry-list">
            {publications.map((publication, index) => (
              <article key={publication.pmid} className={`literature-entry ${index === 0 ? 'literature-entry-lead' : ''}`}>
                <span className="literature-entry-index">
                  {String(page * pageSize + index + 1).padStart(2, '0')}
                </span>
                <div className="literature-entry-main">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <a href={publication.source_url} target="_blank" rel="noreferrer" className="font-mono text-[10px] font-semibold text-[#64816C] hover:underline">
                      PMID {publication.pmid}
                    </a>
                    <span className={`text-[9px] font-semibold uppercase tracking-wide ${
                      publication.abstract ? 'text-[#244638]' : 'text-[#78847C]'
                    }`}>
                      {publication.abstract ? 'Abstract stored' : 'Abstract unavailable'}
                    </span>
                  </div>
                  <button type="button" onClick={() => setSelected(publication)} className="literature-title">
                    {publication.title}
                  </button>
                  <p className="mt-2 text-xs leading-5 text-[#78847C]">
                    {publication.authors.length ? publication.authors.join(', ') : 'Authors not reported'}
                  </p>
                  <p className="mt-1 text-[11px] text-[#52675A]">
                    {[publication.journal, shortDate(publication.pub_date)].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="literature-entry-meta">
                  {publication.doi && (
                    <span className="max-w-52 break-all font-mono text-[9px] text-[#78847C]">DOI · {publication.doi}</span>
                  )}
                  <a href={publication.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#244638] hover:underline">
                    PubMed record <ArrowUpRight size={12} />
                  </a>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-[#244638]">{error ? 'Citation data is unavailable.' : 'No citations match this search.'}</p>
            <p className="mt-2 text-xs text-[#78847C]">
              {error ? 'Retry when the API is available.' : 'Try a different query or retrieve a small PubMed batch.'}
            </p>
          </div>
        )}

        {total > pageSize && (
          <div className="flex items-center justify-between border-t border-[#E6E5DE] px-4 py-3 sm:px-6">
            <span className="text-[10px] text-[#78847C]">Page {page + 1} of {totalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={page === 0 || loading} onClick={() => { setLoading(true); setPage((value) => value - 1); }} className="grid h-8 w-8 place-items-center border border-[#E6E5DE] text-[#244638] disabled:opacity-40" aria-label="Previous publications">
                <ChevronLeft size={15} />
              </button>
              <button type="button" disabled={page + 1 >= totalPages || loading} onClick={() => { setLoading(true); setPage((value) => value + 1); }} className="grid h-8 w-8 place-items-center border border-[#E6E5DE] text-[#244638] disabled:opacity-40" aria-label="Next publications">
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </section>

      {selected && (
        <div className="fixed inset-0 z-[60] flex justify-end bg-[#10251D]/45" onClick={() => setSelected(null)}>
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="publication-detail-title"
            onClick={(event) => event.stopPropagation()}
            className="flex h-full w-full max-w-[560px] flex-col overflow-y-auto bg-[#F7F5EF]"
          >
            <div className="flex items-center justify-between border-b border-[#E6E5DE] px-5 py-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-[#64816C]">Citation details</p>
              <button type="button" onClick={() => setSelected(null)} className="grid h-8 w-8 place-items-center text-[#78847C] hover:bg-[#E6ECE5]" aria-label="Close citation details">
                <X size={16} />
              </button>
            </div>
            <div className="p-5 sm:p-7">
              <a href={selected.source_url} target="_blank" rel="noreferrer" className="font-mono text-xs font-semibold text-[#64816C] hover:underline">
                PMID {selected.pmid}
              </a>
              <h2 id="publication-detail-title" className="display-heading mt-3 text-3xl leading-tight text-[#244638]">{selected.title}</h2>
              <dl className="mt-6">
                <div className="border-t border-[#E6E5DE] py-3">
                  <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Authors</dt>
                  <dd className="mt-1 text-sm leading-6 text-[#26332C]">{selected.authors.length ? selected.authors.join(', ') : 'Not reported'}</dd>
                </div>
                <div className="border-t border-[#E6E5DE] py-3">
                  <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Journal / date</dt>
                  <dd className="mt-1 text-sm text-[#26332C]">{[selected.journal, shortDate(selected.pub_date)].filter(Boolean).join(' · ')}</dd>
                </div>
                <div className="border-t border-[#E6E5DE] py-3">
                  <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">DOI</dt>
                  <dd className="mt-1 break-all font-mono text-sm text-[#26332C]">{selected.doi || 'Not reported by the source'}</dd>
                </div>
                <div className="border-t border-[#E6E5DE] py-3">
                  <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Abstract</dt>
                  <dd className="mt-2 whitespace-pre-line text-sm leading-6 text-[#26332C]">
                    {selected.abstract || 'Abstract text is not stored for this citation. Use the PubMed source record for authoritative article details.'}
                  </dd>
                </div>
              </dl>
              <a href={selected.source_url} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-2 bg-[#244638] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1A3429]">
                Open PubMed record <ExternalLink size={13} />
              </a>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
