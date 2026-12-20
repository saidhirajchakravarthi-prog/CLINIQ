import { useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  FilterX,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiGet, apiPost } from '../lib/api';
import type { CtriTrialRecord, TrialRecord } from '../lib/api';

interface TrialResponse {
  trials: TrialRecord[];
  total: number;
  page: number;
  pageSize: number;
}

interface CtriResponse {
  trials: CtriTrialRecord[];
  total: number;
}

const pageSize = 15;

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))].sort((left, right) => left.localeCompare(right));
}

function StatusTag({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const tone = normalized.includes('recruit') ? 'status-recruiting'
    : normalized.includes('complete') ? 'status-completed'
      : normalized.includes('withdraw') || normalized.includes('terminate') ? 'status-closed'
        : 'status-neutral';

  return (
    <span className={`clinical-status-tag ${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      {status.replaceAll('_', ' ')}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="detail-field">
      <dt className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">{label}</dt>
      <dd className="mt-1 text-sm leading-5 text-[#26332C]">{children || 'Not reported by the source'}</dd>
    </div>
  );
}

function CtriLocation({ location }: { location: unknown }) {
  if (typeof location === 'string') return <li>{location}</li>;
  if (!location || typeof location !== 'object') return null;
  const values = Object.values(location).filter((value): value is string => typeof value === 'string' && value.length > 0);
  return values.length ? <li>{values.join(' · ')}</li> : null;
}

export function ClinicalTrialsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get('q') || '';
  const [sourceMode, setSourceMode] = useState<'clinicaltrials' | 'ctri'>('clinicaltrials');
  const [records, setRecords] = useState<TrialResponse | null>(null);
  const [facets, setFacets] = useState<TrialRecord[]>([]);
  const [ctriTrials, setCtriTrials] = useState<CtriTrialRecord[]>([]);
  const [ctriLoaded, setCtriLoaded] = useState(false);
  const [status, setStatus] = useState('');
  const [phase, setPhase] = useState('');
  const [condition, setCondition] = useState('');
  const [intervention, setIntervention] = useState('');
  const [country, setCountry] = useState('');
  const [sort, setSort] = useState('updated');
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [facetError, setFacetError] = useState('');
  const [syncMessage, setSyncMessage] = useState('');
  const [selectedTrial, setSelectedTrial] = useState<TrialRecord | null>(null);
  const [selectedCtri, setSelectedCtri] = useState<CtriTrialRecord | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<TrialResponse>('/trials?pageSize=100', controller.signal)
      .then((response) => {
        setFacets(response.trials);
        setFacetError('');
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setFacets([]);
          setFacetError(cause instanceof Error ? cause.message : 'Filter options could not be loaded.');
        }
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<CtriResponse>('/ctri-trials?limit=500', controller.signal)
      .then((response) => {
        setCtriTrials(response.trials);
        setCtriLoaded(true);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && sourceMode === 'ctri') {
          setError(cause instanceof Error ? cause.message : 'CTRI import records could not be loaded.');
          setCtriLoaded(true);
        }
      })
    return () => controller.abort();
  }, [reload, sourceMode]);

  useEffect(() => {
    if (sourceMode !== 'clinicaltrials') return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
      sort,
    });
    if (search.trim()) params.set('q', search.trim());
    if (status) params.set('status', status);
    if (phase) params.set('phase', phase);
    if (condition) params.set('condition', condition);
    if (intervention.trim()) params.set('intervention', intervention.trim());
    if (country) params.set('country', country);

    apiGet<TrialResponse>(`/trials?${params}`, controller.signal)
      .then(setRecords)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setRecords(null);
          setError(cause instanceof Error ? cause.message : 'Registry records could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [condition, country, intervention, page, phase, reload, search, sort, sourceMode, status]);

  const conditionOptions = useMemo(() => unique(facets.flatMap((trial) => trial.conditions || [])), [facets]);
  const phaseOptions = useMemo(() => unique(facets.flatMap((trial) => trial.phase?.split(',').map((item) => item.trim()) || [])), [facets]);
  const countryOptions = useMemo(() => unique(facets.flatMap((trial) => trial.countries || [])), [facets]);
  const ctriPhaseOptions = useMemo(() => unique(ctriTrials.map((trial) => trial.phase || '')), [ctriTrials]);
  const ctriCountryOptions = useMemo(() => unique(ctriTrials.flatMap((trial) => trial.countries || [])), [ctriTrials]);

  const filteredCtri = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = ctriTrials.filter((trial) => {
      if (query && !`${trial.ctri_id} ${trial.title} ${trial.sponsor_name || ''}`.toLowerCase().includes(query)) return false;
      if (phase && trial.phase !== phase) return false;
      if (status && trial.status !== status) return false;
      if (country && !(trial.countries || []).some((value) => value.toLowerCase() === country.toLowerCase())) return false;
      return true;
    });
    return filtered.sort((left, right) => {
      if (sort === 'title') return left.title.localeCompare(right.title);
      return (right.last_update_date || right.registration_date || '')
        .localeCompare(left.last_update_date || left.registration_date || '');
    });
  }, [country, ctriTrials, phase, search, sort, status]);

  const total = sourceMode === 'ctri' ? filteredCtri.length : records?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const ctriPage = filteredCtri.slice(page * pageSize, (page + 1) * pageSize);
  const ctriLoading = sourceMode === 'ctri' && !ctriLoaded;
  const visibleTrials = sourceMode === 'ctri' ? ctriPage : records?.trials || [];
  const statusSummary = (() => {
    const counts = new Map<string, number>();
    visibleTrials.forEach((trial) => counts.set(trial.status, (counts.get(trial.status) || 0) + 1));
    return [...counts.entries()].map(([label, count]) => ({ label, count }));
  })();
  const visibleTotal = visibleTrials.length;

  useEffect(() => {
    if (!selectedTrial && !selectedCtri) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setSelectedTrial(null);
        setSelectedCtri(null);
      }
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [selectedCtri, selectedTrial]);

  function resetFilters() {
    prepareFilterUpdate();
    setStatus('');
    setPhase('');
    setCondition('');
    setIntervention('');
    setCountry('');
    setSearchParams({});
    setPage(0);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setLoading(sourceMode === 'clinicaltrials');
    setPage(0);
    const formData = new FormData(event.currentTarget);
    const query = String(formData.get('q') || '').trim();
    setSearchParams(query ? { q: query } : {});
  }

  async function syncRegistry() {
    setSyncing(true);
    setLoading(true);
    setError('');
    setSyncMessage('');
    try {
      const result = await apiPost<{
        recordsRetrieved: number;
        sourceRecordsReturned: number;
        recordsSkipped: number;
      }>('/data-sources/clinicaltrials_gov/sync?pageSize=10&query=oncology');
      setSyncMessage(
        `ClinicalTrials.gov returned ${result.sourceRecordsReturned}; ${result.recordsRetrieved} new records stored and ${result.recordsSkipped} duplicates or invalid records skipped.`,
      );
      setPage(0);
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ClinicalTrials.gov synchronization failed.');
      setLoading(false);
    } finally {
      setSyncing(false);
    }
  }

  function selectSource(source: 'clinicaltrials' | 'ctri') {
    setSourceMode(source);
    setSelectedTrial(null);
    setSelectedCtri(null);
    setCondition('');
    setIntervention('');
    setSort('updated');
    setPage(0);
    setLoading(source === 'clinicaltrials');
    setError('');
  }

  function prepareFilterUpdate() {
    if (sourceMode === 'clinicaltrials') setLoading(true);
    setError('');
  }

  const hasFilters = Boolean(search || status || phase || condition || intervention || country);

  return (
    <div className="mx-auto max-w-[1560px] space-y-6 pb-12">
      <header className="trial-workspace-heading">
        <div>
          <p className="page-eyebrow">Research discovery · public registries</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Clinical trials</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#78847C]">
            Search stored registry records by condition, intervention, phase, status, sponsor, and location.
            Each record links to its original source.
          </p>
        </div>
        {sourceMode === 'clinicaltrials' && (
          <button
            type="button"
            onClick={syncRegistry}
            disabled={syncing}
            className="primary-action"
          >
            {syncing ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            Retrieve 10 public records
          </button>
        )}
      </header>

      <nav className="flex border-b border-[#D8D8CF]" aria-label="Trial registry source">
        <button
          type="button"
          onClick={() => selectSource('clinicaltrials')}
          aria-pressed={sourceMode === 'clinicaltrials'}
          className={`border-b-2 px-4 py-3 text-xs font-semibold ${
            sourceMode === 'clinicaltrials' ? 'border-[#244638] text-[#244638]' : 'border-transparent text-[#78847C] hover:text-[#244638]'
          }`}
        >
          ClinicalTrials.gov
        </button>
        <button
          type="button"
          onClick={() => selectSource('ctri')}
          aria-pressed={sourceMode === 'ctri'}
          className={`border-b-2 px-4 py-3 text-xs font-semibold ${
            sourceMode === 'ctri' ? 'border-[#244638] text-[#244638]' : 'border-transparent text-[#78847C] hover:text-[#244638]'
          }`}
        >
          CTRI imports           <span className="ml-1 font-mono text-[10px]">{ctriLoading ? '…' : ctriTrials.length}</span>
        </button>
      </nav>

      <section className="trial-search-workspace">
        <form onSubmit={submitSearch} className="grid gap-3 p-4 lg:grid-cols-[minmax(240px,1.5fr)_repeat(4,minmax(120px,1fr))_auto] lg:items-end">
          <label className="block">
            <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Search records</span>
            <span className="relative block">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#78847C]" />
              <input
                key={search}
                name="q"
                defaultValue={search}
                placeholder="Title, ID, sponsor or condition"
                className="h-10 w-full border border-[#E6E5DE] bg-[#F7F5EF] pl-9 pr-3 text-xs text-[#26332C] outline-none focus:border-[#64816C]"
              />
            </span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Condition</span>
            <select
              value={condition}
              onChange={(event) => { prepareFilterUpdate(); setCondition(event.target.value); setPage(0); }}
              disabled={sourceMode === 'ctri'}
              className="h-10 w-full border border-[#E6E5DE] bg-[#F7F5EF] px-2.5 text-xs text-[#26332C] disabled:text-[#A0A69F]"
            >
              <option value="">{sourceMode === 'ctri' ? 'Not imported' : 'All conditions'}</option>
              {conditionOptions.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Intervention</span>
            <input
              value={intervention}
              onChange={(event) => { prepareFilterUpdate(); setIntervention(event.target.value); setPage(0); }}
              disabled={sourceMode === 'ctri'}
              placeholder={sourceMode === 'ctri' ? 'Not imported' : 'Filter by name'}
              className="h-10 w-full border border-[#E6E5DE] bg-[#F7F5EF] px-2.5 text-xs text-[#26332C] outline-none focus:border-[#64816C] disabled:text-[#A0A69F]"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Phase</span>
            <select value={phase} onChange={(event) => { prepareFilterUpdate(); setPhase(event.target.value); setPage(0); }} className="h-10 w-full border border-[#E6E5DE] bg-[#F7F5EF] px-2.5 text-xs text-[#26332C]">
              <option value="">All phases</option>
              {(sourceMode === 'ctri' ? ctriPhaseOptions : phaseOptions)
                .map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Country</span>
            <select value={country} onChange={(event) => { prepareFilterUpdate(); setCountry(event.target.value); setPage(0); }} className="h-10 w-full border border-[#E6E5DE] bg-[#F7F5EF] px-2.5 text-xs text-[#26332C]">
              <option value="">All locations</option>
              {(sourceMode === 'ctri' ? ctriCountryOptions : countryOptions).map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <div className="flex gap-2">
            <button type="submit" className="h-10 flex-1 bg-[#244638] px-4 text-xs font-semibold text-white hover:bg-[#1A3429]">
              Search
            </button>
            {hasFilters && (
              <button type="button" onClick={resetFilters} className="grid h-10 w-10 place-items-center border border-[#E6E5DE] text-[#64816C] hover:bg-[#E6ECE5]" aria-label="Clear filters">
                <FilterX size={15} />
              </button>
            )}
          </div>
        </form>

        <div className="flex flex-col gap-3 border-t border-[#E6E5DE] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex items-center gap-2 text-[10px] text-[#78847C]">
            <span className="font-semibold uppercase tracking-wide">Recruitment status</span>
            <select
              value={status}
              onChange={(event) => { prepareFilterUpdate(); setStatus(event.target.value); setPage(0); }}
              className="h-8 min-w-36 border border-[#E6E5DE] bg-white px-2 text-[11px] text-[#26332C]"
            >
              <option value="">All statuses</option>
              {(sourceMode === 'clinicaltrials' ? unique(facets.map((trial) => trial.status)) : unique(ctriTrials.map((trial) => trial.status)))
                .map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-[10px] text-[#78847C]">
            <span className="font-semibold uppercase tracking-wide">Sort</span>
            <select
              value={sort}
              onChange={(event) => { prepareFilterUpdate(); setSort(event.target.value); setPage(0); }}
              className="h-8 border border-[#E6E5DE] bg-white px-2 text-[11px] text-[#26332C]"
            >
              <option value="updated">Recently updated</option>
              <option value="title">Title A–Z</option>
              <option value="enrollment" disabled={sourceMode === 'ctri'}>Enrollment</option>
            </select>
          </label>
          <p className="text-[11px] text-[#78847C]">
            {sourceMode === 'ctri' ? 'Imported CTRI records' : 'ClinicalTrials.gov source records'} · {total.toLocaleString()} matching
          </p>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => { setError(''); setReload((value) => value + 1); }} className="font-semibold underline">Retry</button>
        </div>
      )}
      {facetError && sourceMode === 'clinicaltrials' && (
        <p role="status" className="border-l-2 border-[#D6C4A5] bg-white px-4 py-3 text-xs text-[#78847C]">
          Filter options are incomplete: {facetError}
        </p>
      )}
      {syncMessage && <p role="status" className="border-l-2 border-[#64816C] bg-white px-4 py-3 text-xs text-[#244638]">{syncMessage}</p>}
      {sourceMode === 'ctri' && (
        <p className="border-l-2 border-[#D6C4A5] bg-white px-4 py-3 text-xs leading-5 text-[#78847C]">
          CTRI records are shown only after a structured import. The public search is CAPTCHA-protected; no live CTRI retrieval is claimed.
          <Link to="/data-sources" className="ml-1 font-semibold text-[#244638] underline">View import requirements</Link>
        </p>
      )}

      {sourceMode === 'ctri' && (
        <p className="border-l-2 border-[#D6C4A5] bg-white px-4 py-3 text-xs leading-5 text-[#78847C]">
          CTRI records are shown only after a structured import. The public search is CAPTCHA-protected; no live CTRI retrieval is claimed.
          <Link to="/data-sources" className="ml-1 font-semibold text-[#244638] underline">View import requirements</Link>
        </p>
      )}

      <section className="trial-status-summary" aria-label="Recruitment status mix for current page">
        <div>
          <p className="page-eyebrow">Current result page</p>
          <strong>{loading ? '—' : visibleTotal.toLocaleString()}</strong>
          <span>{sourceMode === 'ctri' ? 'imported records shown' : 'registry records shown'}</span>
        </div>
        <div className="trial-status-breakdown">
          <p>Status mix <span>· current page only</span></p>
          {statusSummary.length ? (
            <>
              <div className="trial-status-meter" role="img" aria-label={statusSummary.map((item) => `${item.label}: ${item.count}`).join(', ')}>
                {statusSummary.map((item) => (
                  <span
                    key={item.label}
                    className={item.label.toLowerCase().includes('recruit') ? 'status-meter-recruiting' : item.label.toLowerCase().includes('complete') ? 'status-meter-completed' : 'status-meter-other'}
                    style={{ width: `${(item.count / visibleTotal) * 100}%` }}
                    title={`${item.label.replaceAll('_', ' ')}: ${item.count}`}
                  />
                ))}
              </div>
              <ul>
                {statusSummary.map((item) => (
                  <li key={item.label}>
                    <span className={item.label.toLowerCase().includes('recruit') ? 'status-key-recruiting' : item.label.toLowerCase().includes('complete') ? 'status-key-completed' : 'status-key-other'} />
                    {item.label.replaceAll('_', ' ')} <strong>{item.count}</strong>
                  </li>
                ))}
              </ul>
            </>
          ) : <span className="trial-status-empty">{loading ? 'Loading returned records…' : 'No status data for this page.'}</span>}
        </div>
        <p className="trial-result-total">
          {sourceMode === 'ctri' ? 'Imported CTRI records' : 'ClinicalTrials.gov source records'}
          <strong>{total.toLocaleString()}</strong> matching
        </p>
      </section>

      <section className="trial-results-workspace">
        <div className="flex items-center justify-between border-b border-[#E6E5DE] px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-sm font-semibold text-[#244638]">
              {sourceMode === 'ctri' ? 'Imported CTRI records' : 'Registry study records'}
            </h2>
            <p className="mt-1 text-[10px] text-[#78847C]">Source fields are displayed as reported; unavailable values are not inferred.</p>
          </div>
          <span className="font-mono text-[11px] text-[#78847C]">{total.toLocaleString()} records</span>
        </div>

        {sourceMode === 'clinicaltrials' ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left">
              <thead className="bg-[#F7F5EF] text-[9px] uppercase tracking-[0.12em] text-[#78847C]">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Registry / study</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Condition</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Phase</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Sponsor</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Enrollment</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Updated</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E5DE]">
                {loading ? (
                  <tr><td colSpan={8} className="px-4 py-14 text-center text-sm text-[#78847C]"><LoaderCircle size={17} className="mr-2 inline animate-spin" />Loading registry records…</td></tr>
                ) : records?.trials.length ? records.trials.map((trial) => (
                  <tr key={trial.nct_id} className="trial-result-row">
                    <td className="max-w-[360px] px-4 py-4">
                      <button type="button" onClick={() => setSelectedTrial(trial)} className="text-left">
                        <span className="font-mono text-[10px] font-semibold text-[#64816C] hover:underline">{trial.nct_id}</span>
                        <span className="mt-1 block text-xs font-semibold leading-5 text-[#26332C]">{trial.title}</span>
                      </button>
                    </td>
                    <td className="max-w-[180px] px-4 py-4 text-xs leading-5 text-[#52675A]">
                      {trial.conditions?.length ? (
                        <>
                          {trial.conditions.slice(0, 2).join(', ')}
                          {trial.conditions.length > 2 && (
                            <span className="mt-1 block text-[10px] text-[#78847C]">
                              +{trial.conditions.length - 2} more reported
                            </span>
                          )}
                        </>
                      ) : 'Not reported'}
                    </td>
                    <td className="px-4 py-4 text-xs text-[#26332C]">{trial.phase || 'Not reported'}</td>
                    <td className="px-4 py-4"><StatusTag status={trial.status} /></td>
                    <td className="max-w-[170px] px-4 py-4 text-xs text-[#52675A]">{trial.sponsor_name || 'Not reported'}</td>
                    <td className="px-4 py-4 text-xs text-[#26332C]">
                      {trial.enrollment_count ?? 'Not reported'}
                      {trial.enrollment_type && <span className="mt-1 block text-[9px] uppercase text-[#78847C]">{trial.enrollment_type.toLowerCase()}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-[10px] text-[#78847C]">{trial.source_updated_at || 'Not reported'}</td>
                    <td className="px-4 py-4">
                      <a href={trial.source_url || `https://clinicaltrials.gov/study/${trial.nct_id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold text-[#244638] hover:underline">
                        ClinicalTrials.gov <ArrowUpRight size={12} />
                      </a>
                    </td>
                  </tr>
                )) : (
                  <tr><td colSpan={8} className="px-4 py-14 text-center text-sm text-[#78847C]">
                    {error ? 'Registry records could not be loaded.' : 'No studies match the current search. Adjust filters or sync a small public batch.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        ) : ctriLoading ? (
          <p className="px-4 py-14 text-center text-sm text-[#78847C]"><LoaderCircle size={16} className="mr-2 inline animate-spin" />Loading imported CTRI records…</p>
        ) : (
          ctriTrials.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left">
                <thead className="bg-[#F7F5EF] text-[9px] uppercase tracking-[0.12em] text-[#78847C]">
                  <tr><th scope="col" className="px-4 py-3 font-semibold">CTRI ID / study</th><th scope="col" className="px-4 py-3 font-semibold">Phase</th><th scope="col" className="px-4 py-3 font-semibold">Status</th><th scope="col" className="px-4 py-3 font-semibold">Sponsor</th><th scope="col" className="px-4 py-3 font-semibold">Registration</th><th scope="col" className="px-4 py-3 font-semibold">Imported source</th></tr>
                </thead>
                <tbody className="divide-y divide-[#E6E5DE]">
                  {ctriPage.length ? ctriPage.map((trial) => (
                    <tr key={trial.ctri_id} className="trial-result-row">
                      <td className="max-w-[360px] px-4 py-4">
                        <button type="button" onClick={() => setSelectedCtri(trial)} className="text-left">
                          <span className="font-mono text-[10px] font-semibold text-[#64816C] hover:underline">{trial.ctri_id}</span>
                          <span className="mt-1 block text-xs font-semibold leading-5 text-[#26332C]">{trial.title}</span>
                        </button>
                      </td>
                      <td className="px-4 py-4 text-xs text-[#26332C]">{trial.phase || 'Not reported'}</td>
                      <td className="px-4 py-4"><StatusTag status={trial.status} /></td>
                      <td className="px-4 py-4 text-xs text-[#52675A]">{trial.sponsor_name || 'Not reported'}</td>
                      <td className="px-4 py-4 text-xs text-[#78847C]">{trial.registration_date || 'Not reported'}</td>
                      <td className="px-4 py-4 text-xs text-[#78847C]">{trial.import_source || 'Not recorded'}</td>
                    </tr>
                  )) : (
                    <tr><td colSpan={6} className="px-4 py-12 text-center text-xs text-[#78847C]">No imported CTRI records match these filters.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid gap-6 p-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-8">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">No imported records</p>
                <h3 className="display-heading mt-2 text-2xl text-[#244638]">CTRI is import-required</h3>
                <p className="mt-2 max-w-xl text-sm leading-6 text-[#78847C]">
                  The public search is protected by CAPTCHA. CLINIQ does not claim live CTRI access; records appear here only after an authorized structured import.
                </p>
              </div>
              <Link to="/data-sources" className="inline-flex items-center gap-2 border border-[#244638] px-4 py-2.5 text-xs font-semibold text-[#244638] hover:bg-[#E6ECE5]">
                Review source status <ArrowUpRight size={14} />
              </Link>
            </div>
          )
        )}

        {total > pageSize && (
          <div className="flex items-center justify-between border-t border-[#E6E5DE] px-4 py-3 text-[11px] text-[#78847C]">
            <span>Page {page + 1} of {totalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={page === 0 || loading} onClick={() => { setLoading(true); setPage((value) => value - 1); }} className="grid h-8 w-8 place-items-center border border-[#E6E5DE] disabled:opacity-40" aria-label="Previous page">
                <ChevronLeft size={15} />
              </button>
              <button type="button" disabled={page + 1 >= totalPages || loading} onClick={() => { setLoading(true); setPage((value) => value + 1); }} className="grid h-8 w-8 place-items-center border border-[#E6E5DE] disabled:opacity-40" aria-label="Next page">
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </section>

      {(selectedTrial || selectedCtri) && (
        <div className="fixed inset-0 z-[60] flex justify-end bg-[#10251D]/45" onClick={() => { setSelectedTrial(null); setSelectedCtri(null); }}>
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="study-detail-title"
            onClick={(event) => event.stopPropagation()}
            className="flex h-full w-full max-w-[540px] flex-col overflow-y-auto bg-[#F7F5EF] shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#E6E5DE] bg-[#F7F5EF]/95 px-5 py-4 backdrop-blur-sm">
              <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-[#64816C]">Study record details</p>
              <button type="button" onClick={() => { setSelectedTrial(null); setSelectedCtri(null); }} className="grid h-8 w-8 place-items-center text-[#78847C] hover:bg-[#E6ECE5]" aria-label="Close study details">
                <X size={17} />
              </button>
            </div>
            <div className="p-5 sm:p-7">
              {selectedTrial ? (
                <>
                  <a href={selectedTrial.source_url || `https://clinicaltrials.gov/study/${selectedTrial.nct_id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-[#64816C] hover:underline">
                    {selectedTrial.nct_id} <ArrowUpRight size={12} />
                  </a>
                  <h2 id="study-detail-title" className="display-heading mt-3 text-3xl leading-tight text-[#244638]">{selectedTrial.title}</h2>
                  <div className="mt-4 flex flex-wrap items-center gap-4">
                    <StatusTag status={selectedTrial.status} />
                    <span className="text-xs text-[#78847C]">{selectedTrial.phase || 'Phase not reported'}</span>
                    <span className="text-xs text-[#78847C]">{selectedTrial.study_type || 'Study type not reported'}</span>
                  </div>
                  <dl className="study-detail-fields">
                    <Field label="Official title">{selectedTrial.official_title}</Field>
                    <Field label="Sponsor and class">
                      {[selectedTrial.sponsor_name, selectedTrial.lead_sponsor_class].filter(Boolean).join(' · ')}
                    </Field>
                    <Field label="Study design">{selectedTrial.study_type}</Field>
                    <Field label="Conditions">{selectedTrial.conditions?.join(', ')}</Field>
                    <Field label="Interventions">
                      {selectedTrial.interventions?.length
                        ? selectedTrial.interventions.map((item) => `${item.name || 'Name not reported'}${item.type ? ` · ${item.type}` : ''}`).join('; ')
                        : 'No intervention is reported'}
                    </Field>
                    <Field label="Enrollment">
                      {selectedTrial.enrollment_count === null || selectedTrial.enrollment_count === undefined
                        ? 'Not reported'
                        : `${selectedTrial.enrollment_count.toLocaleString()}${selectedTrial.enrollment_type ? ` · ${selectedTrial.enrollment_type.toLowerCase()}` : ''}`}
                    </Field>
                    <Field label="Countries">{selectedTrial.countries?.join(', ')}</Field>
                    <Field label="Study timeline">
                      {[
                        selectedTrial.start_date && `Start ${selectedTrial.start_date}`,
                        selectedTrial.primary_completion_date && `Primary completion ${selectedTrial.primary_completion_date}`,
                        selectedTrial.completion_date && `Completion ${selectedTrial.completion_date}`,
                      ].filter(Boolean).join(' · ')}
                    </Field>
                    <Field label="Research locations">
                      {selectedTrial.locations?.length ? (
                        <ul className="study-location-list">
                          {selectedTrial.locations.map((location, index) => (
                            <li key={`${location.facility || 'location'}-${location.city}-${location.state}-${index}`}>
                              {[location.facility, location.city, location.state, location.country].filter(Boolean).join(' · ')}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </Field>
                    <Field label="Primary outcomes">
                      {selectedTrial.primary_outcomes?.map((outcome) => (
                        [outcome.measure, outcome.timeFrame, outcome.description].filter(Boolean).join(' · ')
                      )).filter(Boolean).join('; ')}
                    </Field>
                    <Field label="Secondary outcomes">
                      {selectedTrial.secondary_outcomes?.map((outcome) => (
                        [outcome.measure, outcome.timeFrame].filter(Boolean).join(' · ')
                      )).filter(Boolean).join('; ')}
                    </Field>
                    <Field label="Last updated">{selectedTrial.source_updated_at}</Field>
                    <Field label="Eligibility criteria">
                      {selectedTrial.eligibility_criteria
                        ? `${selectedTrial.eligibility_criteria.slice(0, 1400)}${selectedTrial.eligibility_criteria.length > 1400 ? '…' : ''}`
                        : null}
                    </Field>
                  </dl>
                  <a href={selectedTrial.source_url || `https://clinicaltrials.gov/study/${selectedTrial.nct_id}`} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-2 bg-[#244638] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1A3429]">
                    Open original registry record <ArrowUpRight size={14} />
                  </a>
                </>
              ) : selectedCtri && (
                <>
                  <p className="font-mono text-xs font-semibold text-[#64816C]">{selectedCtri.ctri_id}</p>
                  <h2 id="study-detail-title" className="display-heading mt-3 text-3xl leading-tight text-[#244638]">{selectedCtri.title}</h2>
                  <div className="mt-4 flex flex-wrap items-center gap-4">
                    <StatusTag status={selectedCtri.status} />
                    <span className="text-xs text-[#78847C]">{selectedCtri.phase || 'Phase not reported'}</span>
                    <span className="text-xs text-[#78847C]">{selectedCtri.study_type || 'Study type not reported'}</span>
                  </div>
                  <dl className="mt-6">
                    <Field label="Sponsor">{selectedCtri.sponsor_name}</Field>
                    <Field label="Registration date">{selectedCtri.registration_date}</Field>
                    <Field label="Last update">{selectedCtri.last_update_date}</Field>
                    <Field label="Import source">{selectedCtri.import_source}</Field>
                    <Field label="Reported locations">
                      {selectedCtri.locations?.length ? (
                        <ul className="space-y-1">{selectedCtri.locations.map((location, index) => <CtriLocation key={index} location={location} />)}</ul>
                      ) : null}
                    </Field>
                  </dl>
                  <p className="mt-5 border-l-2 border-[#D6C4A5] bg-white px-3 py-3 text-xs leading-5 text-[#78847C]">
                    This record was imported. Verify its current status and fields against the original CTRI source.
                  </p>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
