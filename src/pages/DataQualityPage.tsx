import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  LoaderCircle,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { QualityFinding } from '../lib/api';

interface FindingsResponse {
  findings: QualityFinding[];
  total: number;
}

type FindingStatus = 'open' | 'resolved' | 'dismissed';

function formatTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}

export function DataQualityPage() {
  const [findings, setFindings] = useState<QualityFinding[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<FindingStatus | ''>('open');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: '100' });
    if (status) query.set('status', status);
    apiGet<FindingsResponse>(`/ai/findings?${query}`, controller.signal)
      .then((response) => {
        setFindings(response.findings);
        setTotal(response.total);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setFindings([]);
          setTotal(0);
          setError(cause instanceof Error ? cause.message : 'Data-quality evidence could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload, status]);

  async function runChecks() {
    setRunning(true);
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const result = await apiPost<{
        findingsCount: number;
        openFindings: number;
        ruleBased: boolean;
      }>('/ai/run-audit');
      setMessage(
        `${result.findingsCount} source metadata checks evaluated; ${result.openFindings} findings remain open. Deterministic rules only.`,
      );
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Metadata checks could not be completed.');
      setLoading(false);
    } finally {
      setRunning(false);
    }
  }

  async function updateFinding(finding: QualityFinding) {
    const nextStatus: FindingStatus = finding.status === 'open' ? 'resolved' : 'open';
    setLoading(true);
    setError('');
    try {
      await apiPost(`/ai/findings/${encodeURIComponent(finding.finding_id)}/review`, {
        status: nextStatus,
        notes: nextStatus === 'resolved' ? 'Reviewed in the source metadata quality workspace.' : '',
      });
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Finding review status could not be updated.');
      setLoading(false);
    }
  }

  const openCount = findings.filter((finding) => finding.status === 'open').length;
  const resolvedCount = findings.filter((finding) => finding.status === 'resolved').length;
  const severityCounts = findings.reduce<Record<string, number>>((counts, finding) => {
    counts[finding.severity] = (counts[finding.severity] || 0) + 1;
    return counts;
  }, {});

  return (
    <div className="quality-workspace">
      <header className="quality-workspace-heading">
        <div>
          <p className="page-eyebrow">Evidence review · deterministic checks</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Data quality</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[#78847C]">
            Findings describe stored source-metadata coverage. They are not clinical assessments, diagnoses, or validated decision-support outputs.
          </p>
        </div>
        <button
          type="button"
          onClick={runChecks}
          disabled={running}
          className="primary-action"
        >
          {running ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          Run source checks
        </button>
      </header>

      <section className="quality-overview">
        <div className="quality-total">
          <p className="page-eyebrow">Filtered source findings</p>
          <strong>{loading ? '—' : total.toLocaleString()}</strong>
          <span>{status ? `${status} findings` : 'All review states'}</span>
        </div>
        <div className="quality-severity">
          <div className="quality-severity-heading">
            <div>
              <p className="page-eyebrow">Loaded records</p>
              <h2>Severity distribution</h2>
            </div>
            <span>Up to 100 matching findings</span>
          </div>
          <div className="quality-severity-meter" role="img" aria-label={`${openCount} open and ${resolvedCount} resolved findings among loaded records`}>
            {findings.length ? (['critical', 'warning', 'info'] as const).map((severity) => {
              const count = severityCounts[severity] || 0;
              return count ? (
                <span
                  key={severity}
                  className={`quality-meter-${severity}`}
                  style={{ width: `${(count / findings.length) * 100}%` }}
                  title={`${severity}: ${count}`}
                />
              ) : null;
            }) : null}
          </div>
          <ul className="quality-severity-legend">
            {(['critical', 'warning', 'info'] as const).map((severity) => {
              const count = severityCounts[severity] || 0;
              return (
                <li key={severity}>
                  <span className={`quality-key-${severity}`} />
                  <span>{severity}</span>
                  <strong>{loading ? '—' : count}</strong>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => { setError(''); setLoading(true); setReload((value) => value + 1); }} className="font-semibold underline">Retry</button>
        </div>
      )}
      {message && <p role="status" className="border-l-2 border-[#64816C] bg-white px-4 py-3 text-xs leading-5 text-[#244638]">{message}</p>}

      <section className="quality-ledger">
        <div className="flex flex-col gap-3 border-b border-[#E6E5DE] px-4 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-6">
          <div>
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Quality ledger</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">Rule findings and evidence</h2>
          </div>
          <label className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-wide text-[#78847C]">
            Review status
            <select
              value={status}
              onChange={(event) => { setStatus(event.target.value as FindingStatus | ''); setLoading(true); setError(''); }}
              className="h-9 border border-[#E6E5DE] bg-[#F7F5EF] px-2 text-[11px] font-normal normal-case tracking-normal text-[#26332C]"
            >
              <option value="open">Open</option>
              <option value="resolved">Resolved</option>
              <option value="dismissed">Dismissed</option>
              <option value="">All statuses</option>
            </select>
          </label>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-[#78847C]">
            <LoaderCircle size={15} className="animate-spin" /> Loading source findings…
          </div>
        ) : findings.length ? (
          <div className="divide-y divide-[#E6E5DE]">
            {findings.map((finding) => (
              <article key={finding.finding_id} className="quality-finding-row">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {finding.severity === 'warning' || finding.severity === 'critical'
                      ? <CircleAlert size={14} className="text-[#A66B29]" />
                      : <Check size={14} className="text-[#64816C]" />}
                    <h3 className="text-sm font-semibold text-[#244638]">{finding.rule_name}</h3>
                    <span className="border border-[#E6E5DE] px-1.5 py-0.5 font-mono text-[9px] text-[#78847C]">{finding.rule_id}</span>
                    <span className="text-[9px] font-semibold uppercase tracking-wide text-[#78847C]">{finding.severity}</span>
                    <span className="text-[9px] uppercase tracking-wide text-[#78847C]">{finding.status}</span>
                  </div>
                  <p className="mt-2 max-w-4xl text-xs leading-5 text-[#52675A]">{finding.evidence}</p>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[#78847C]">
                    <span>{finding.source_type} · {finding.source_id}</span>
                    <span>Field · {finding.field_name || 'Not specified'}</span>
                    <span>Detected · {formatTime(finding.detected_at)}</span>
                  </div>
                  {finding.source_url && (
                    <a href={finding.source_url} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-semibold text-[#244638] hover:underline">
                      Open source record <ArrowUpRight size={11} />
                    </a>
                  )}
                  {finding.resolution_notes && finding.status !== 'open' && (
                    <p className="mt-3 border-l-2 border-[#D6C4A5] bg-[#F7F5EF] px-3 py-2 text-[10px] leading-5 text-[#78847C]">
                      Review note · {finding.resolution_notes}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => updateFinding(finding)}
                  disabled={loading}
                  className="inline-flex h-9 items-center justify-center gap-2 self-start border border-[#E6E5DE] px-3 text-[10px] font-semibold text-[#244638] hover:bg-[#E6ECE5] disabled:opacity-50"
                >
                  <RotateCw size={12} /> {finding.status === 'open' ? 'Mark reviewed' : 'Reopen'}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-[#244638]">{error ? 'Quality evidence is unavailable.' : 'No findings in this review state.'}</p>
            <p className="mt-2 text-xs text-[#78847C]">
              {error ? 'Retry when the API is available.' : 'Run source checks to evaluate metadata currently stored in CLINIQ.'}
            </p>
          </div>
        )}
      </section>
      <p className="text-[10px] leading-5 text-[#78847C]">
        No Gemini service, AI confidence score, clinical decision model, or medical diagnosis is connected to this module.
      </p>
    </div>
  );
}
