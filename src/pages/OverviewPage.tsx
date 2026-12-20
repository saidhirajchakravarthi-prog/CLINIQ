import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Database,
  FlaskConical,
  LockKeyhole,
  RefreshCw,
  ScanLine,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, apiGet } from '../lib/api';
import type {
  DashboardResponse,
  DataSource,
  QualityFinding,
  SyncHistoryRecord,
} from '../lib/api';
import { DashboardSourcePanel } from '../components/dashboard/DashboardSourcePanel';
import { ResearchAnalytics } from '../components/dashboard/ResearchAnalytics';
import { SourceInventoryChart } from '../components/dashboard/SourceInventoryChart';

interface FindingsResponse {
  findings: QualityFinding[];
  total: number;
}

interface SyncHistoryResponse {
  history: SyncHistoryRecord[];
  total: number;
}

interface RetentionResponse {
  retentionRate: number;
  participantsWithVisits: number;
  retainedParticipants: number;
}

interface ComplianceResponse {
  complianceRate: number;
  deviations: { total: number; openCount: number; resolvedCount: number; criticalCount: number; openRate: number };
}

const publicSourceIds = new Set(['clinicaltrials_gov', 'pubmed_ncbi', 'tcia_imaging']);
const emptySources: DataSource[] = [];

function formatTime(value: string | null | undefined) {
  if (!value) return 'Not yet retrieved';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

function formatRelativeTime(value: string | null) {
  if (!value) return 'Not yet retrieved';
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return 'Time unavailable';

  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (minutes < 0) return 'Recently retrieved';
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

function statusClass(status: string) {
  const value = status.toLowerCase();
  if (value.includes('recruit')) return 'recruiting';
  if (value.includes('complete')) return 'completed';
  if (value.includes('withdraw') || value.includes('terminat')) return 'closed';
  return 'neutral';
}

function TrialStatus({ status }: { status: string }) {
  return <span className={`dashboard-status-tag dashboard-status-${statusClass(status)}`}>{status.replaceAll('_', ' ')}</span>;
}

export function OverviewPage() {
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [findings, setFindings] = useState<QualityFinding[]>([]);
  const [findingsTotal, setFindingsTotal] = useState<number | null>(null);
  const [syncHistory, setSyncHistory] = useState<SyncHistoryRecord[]>([]);
  const [retention, setRetention] = useState<RetentionResponse | null>(null);
  const [compliance, setCompliance] = useState<ComplianceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.allSettled([
      apiGet<DashboardResponse>('/dashboard/stats', signal),
      apiGet<FindingsResponse>('/ai/findings?limit=4&status=open', signal),
      apiGet<SyncHistoryResponse>('/sync-history?limit=5', signal),
      apiGet<RetentionResponse>('/analytics/retention', signal),
      apiGet<ComplianceResponse>('/analytics/protocol-compliance', signal),
    ])
      .then((results) => {
        const [stats, quality, history, retentionResult, complianceResult] = results;
        if (stats.status === 'fulfilled') setDashboard(stats.value);
        if (quality.status === 'fulfilled') {
          setFindings(quality.value.findings);
          setFindingsTotal(quality.value.total);
        }
        if (history.status === 'fulfilled') setSyncHistory(history.value.history);
        if (retentionResult.status === 'fulfilled') setRetention(retentionResult.value);
        if (complianceResult.status === 'fulfilled') setCompliance(complianceResult.value);
        setError('');
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) {
          setError(cause instanceof ApiError ? cause.message : 'Research workspace data could not be loaded.');
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  const sources = dashboard?.sources ?? emptySources;
  const sourceById = useMemo(
    () => new Map(sources.map((source) => [source.id, source])),
    [sources],
  );
  const publicSources = sources.filter((source) => publicSourceIds.has(source.id));
  const connectedPublicSources = publicSources.filter((source) => source.status === 'Connected').length;
  const latestPublicSync = publicSources
    .map((source) => source.last_sync)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => right.localeCompare(left))[0] || null;

  const inventoryItems = useMemo(() => {
    if (!dashboard) return [];
    return [
      {
        label: 'Clinical trials',
        count: dashboard.metrics.registeredStudiesRetrieved,
        source: sourceById.get('clinicaltrials_gov')?.name || 'ClinicalTrials.gov',
      },
      {
        label: 'Publications',
        count: dashboard.metrics.publicationsRetrieved,
        source: sourceById.get('pubmed_ncbi')?.name || 'PubMed / NCBI',
      },
      {
        label: 'Imaging collections',
        count: dashboard.metrics.imagingCollectionsRetrieved,
        source: sourceById.get('tcia_imaging')?.name || 'TCIA',
      },
      {
        label: 'Imaging series',
        count: dashboard.metrics.imagingSeriesRetrieved,
        source: sourceById.get('tcia_imaging')?.name || 'TCIA',
      },
    ];
  }, [dashboard, sourceById]);

  function refreshWorkspace() {
    setLoading(true);
    setError('');
    setReload((value) => value + 1);
  }

  return (
    <div className="executive-page">
      <section className="executive-hero">
        <div className="executive-hero-wash" aria-hidden="true" />
        <div className="executive-hero-copy">
          <p className="hero-kicker">CLINIQ · RESEARCH INTELLIGENCE</p>
          <h1>Advanced Clinical Intelligence</h1>
          <p className="hero-description">Real-time research. Real-world impact. Explore trusted records and traceable evidence from connected research sources.</p>
          <div className="hero-actions">
            <Link to="/clinical-trials" className="hero-primary-link">
              Explore platform <ArrowUpRight size={14} />
            </Link>
            <button type="button" onClick={refreshWorkspace} disabled={loading} className="hero-refresh">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              Refresh data
            </button>
          </div>
        </div>
      </section>

      <div className="dashboard-source-band">
        <DashboardSourcePanel
          sources={sources}
          loading={loading}
          error={!dashboard ? error : undefined}
        />
      </div>

      {error && (
        <div role="alert" className="page-alert">
          <span>{error}</span>
          <button type="button" onClick={refreshWorkspace}>Retry</button>
        </div>
      )}

      <section className="dashboard-metric-strip" aria-label="Verified research records">
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon"><FlaskConical size={21} /></span>
          <div>
            <strong>{loading ? '—' : dashboard?.metrics.registeredStudiesRetrieved.toLocaleString() ?? 'Unavailable'}</strong>
            <h2>Clinical trials</h2>
            <p>{sourceById.get('clinicaltrials_gov')?.name || 'ClinicalTrials.gov'}</p>
          </div>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon"><BookOpen size={21} /></span>
          <div>
            <strong>{loading ? '—' : dashboard?.metrics.publicationsRetrieved.toLocaleString() ?? 'Unavailable'}</strong>
            <h2>Publications</h2>
            <p>{sourceById.get('pubmed_ncbi')?.name || 'PubMed / NCBI'}</p>
          </div>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon"><Database size={21} /></span>
          <div>
            <strong>{loading ? '—' : dashboard?.metrics.imagingCollectionsRetrieved.toLocaleString() ?? 'Unavailable'}</strong>
            <h2>Imaging collections</h2>
            <p>{sourceById.get('tcia_imaging')?.name || 'TCIA'}</p>
          </div>
        </article>
        <article className="dashboard-metric">
          <span className="dashboard-metric-icon"><ScanLine size={21} /></span>
          <div>
            <strong>{loading ? '—' : dashboard?.metrics.imagingSeriesRetrieved.toLocaleString() ?? 'Unavailable'}</strong>
            <h2>Imaging series</h2>
            <p>TCIA metadata</p>
          </div>
        </article>
        <Link to="/data-sources" className="dashboard-metric dashboard-freshness-metric">
          <span className="dashboard-metric-icon"><RefreshCw size={21} /></span>
          <div>
            <strong>{loading ? 'Checking…' : formatRelativeTime(latestPublicSync)}</strong>
            <h2>Data freshness</h2>
            <p>
              {loading
                ? 'Checking public sources'
                : `${connectedPublicSources}/${publicSources.length || '—'} public sources connected`}
            </p>
          </div>
        </Link>
      </section>

      {(retention || compliance) && (
        <section className="dashboard-metric-strip" aria-label="Clinical operations analytics">
          {retention && (
            <article className="dashboard-metric">
              <div>
                <strong>{retention.retentionRate.toFixed(1)}%</strong>
                <h2>Visit retention</h2>
                <p>{retention.retainedParticipants} of {retention.participantsWithVisits} participants with visits</p>
              </div>
            </article>
          )}
          {compliance && (
            <article className="dashboard-metric">
              <div>
                <strong>{compliance.complianceRate.toFixed(1)}%</strong>
                <h2>Visit compliance</h2>
                <p>{compliance.deviations.openCount} open · {compliance.deviations.criticalCount} critical deviations</p>
              </div>
            </article>
          )}
        </section>
      )}

      <section className="dashboard-analytics-grid" aria-label="Research analytics">
        <ResearchAnalytics
          status={(dashboard?.statusDistribution || []).map(({ status, count }) => ({ label: status, count }))}
          phase={(dashboard?.phaseDistribution || []).map(({ phase, count }) => ({ label: phase, count }))}
          conditions={(dashboard?.conditionDistribution || []).map(({ condition, count }) => ({ label: condition, count }))}
          modalities={(dashboard?.imagingModalityDistribution || []).map(({ modality, count }) => ({ label: modality, count }))}
          studyTotal={dashboard?.metrics.registeredStudiesRetrieved}
          loading={loading}
        />
        <SourceInventoryChart items={inventoryItems} loading={loading} />
      </section>

      <section className="dashboard-recent-grid" aria-label="Recently retrieved source records">
        <section className="dashboard-record-card">
          <header className="dashboard-card-heading">
            <div>
              <h2>Recent Clinical Trials</h2>
              <p>Stored source records · ClinicalTrials.gov</p>
            </div>
            <Link to="/clinical-trials" className="dashboard-view-all">
              View all <ArrowUpRight size={13} />
            </Link>
          </header>
          {loading ? (
            <p className="dashboard-empty-state">Loading registry records…</p>
          ) : dashboard?.recentTrials.length ? (
            <div className="dashboard-table-scroll">
              <table className="dashboard-data-table dashboard-trials-table">
                <thead>
                  <tr><th scope="col">NCT identifier</th><th scope="col">Study title</th><th scope="col">Phase</th><th scope="col">Status</th></tr>
                </thead>
                <tbody>
                  {dashboard.recentTrials.slice(0, 3).map((trial) => (
                    <tr key={trial.nct_id}>
                      <td><a href={trial.source_url || `https://clinicaltrials.gov/study/${trial.nct_id}`} target="_blank" rel="noreferrer">{trial.nct_id}</a></td>
                      <td className="dashboard-title-cell" title={trial.title}>{trial.title}</td>
                      <td title={trial.phase || 'Not reported'}>{trial.phase || 'Not reported'}</td>
                      <td><TrialStatus status={trial.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="dashboard-empty-state">{error ? 'Trial records are unavailable.' : 'No registry records are stored.'}</p>
          )}
        </section>

        <section className="dashboard-record-card">
          <header className="dashboard-card-heading">
            <div>
              <h2>Latest Publications</h2>
              <p>Retrieved citation metadata · PubMed / NCBI</p>
            </div>
            <Link to="/publications" className="dashboard-view-all">
              View all <ArrowUpRight size={13} />
            </Link>
          </header>
          {loading ? (
            <p className="dashboard-empty-state">Loading publication records…</p>
          ) : dashboard?.recentPublications.length ? (
            <div className="dashboard-table-scroll">
              <table className="dashboard-data-table dashboard-publications-table">
                <thead>
                  <tr><th scope="col">PMID</th><th scope="col">Article title</th><th scope="col">Journal</th><th scope="col">Date</th></tr>
                </thead>
                <tbody>
                  {dashboard.recentPublications.slice(0, 3).map((publication) => (
                    <tr key={publication.pmid}>
                      <td><a href={publication.source_url} target="_blank" rel="noreferrer">{publication.pmid}</a></td>
                      <td className="dashboard-title-cell" title={publication.title}>{publication.title}</td>
                      <td>{publication.journal || 'Not reported'}</td>
                      <td>{publication.pub_date || 'Not reported'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="dashboard-empty-state">{error ? 'Publication records are unavailable.' : 'No PubMed records are stored.'}</p>
          )}
        </section>

        <section className="dashboard-imaging-card">
          <header className="dashboard-card-heading">
            <div>
              <h2>Imaging Datasets</h2>
              <p>TCIA collection metadata</p>
            </div>
            <Link to="/imaging" className="dashboard-view-all">
              View all <ArrowUpRight size={13} />
            </Link>
          </header>
          {loading ? (
            <p className="dashboard-empty-state">Loading collection metadata…</p>
          ) : dashboard?.recentImagingCollections.length ? (
            <div className="dashboard-imaging-preview">
              <div className="dashboard-imaging-art" aria-hidden="true">
                <ScanLine size={32} strokeWidth={1.3} />
                <span>TCIA</span>
              </div>
              <div className="dashboard-imaging-copy">
                <span className="dashboard-collection-id">{dashboard.recentImagingCollections[0].collection_id}</span>
                <h3>{dashboard.recentImagingCollections[0].collection_name}</h3>
                <p title={`Retrieved ${formatTime(dashboard.recentImagingCollections[0].last_sync)}`}>
                  TCIA metadata · retrieved {formatRelativeTime(dashboard.recentImagingCollections[0].last_sync)}
                </p>
                <p className="dashboard-image-boundary">No diagnostic images rendered</p>
                {dashboard.recentImagingCollections[0].source_url && (
                  <a href={dashboard.recentImagingCollections[0].source_url} target="_blank" rel="noreferrer">
                    TCIA source <ArrowUpRight size={11} />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <p className="dashboard-empty-state">{error ? 'Imaging collections are unavailable.' : 'No TCIA collections are stored.'}</p>
          )}
          <Link to="/imaging" className="dashboard-imaging-action">Browse imaging archive <ArrowUpRight size={12} /></Link>
        </section>
      </section>

      <section className="dashboard-stewardship-grid">
        <section className="dashboard-stewardship-card">
          <header className="dashboard-card-heading">
            <div>
              <h2>Data quality findings</h2>
              <p>Deterministic source-metadata checks · not clinical AI</p>
            </div>
            <Link to="/ai-intelligence" className="dashboard-view-all">
              Review <ArrowUpRight size={13} />
            </Link>
          </header>
          <p className="dashboard-stewardship-summary">
            {findingsTotal === null
              ? 'Finding totals unavailable.'
              : `${findingsTotal.toLocaleString()} open source-metadata findings`}
          </p>
          {loading ? (
            <p className="dashboard-empty-state">Loading review evidence…</p>
          ) : findings.length ? (
            <ul className="dashboard-finding-list">
              {findings.slice(0, 3).map((finding) => (
                <li key={finding.finding_id}>
                  <span className={`dashboard-finding-severity dashboard-finding-${finding.severity}`} />
                  <div>
                    <h3>{finding.rule_name}</h3>
                    <p>{finding.evidence}</p>
                    {finding.source_url && <a href={finding.source_url} target="_blank" rel="noreferrer">{finding.source_id} <ArrowUpRight size={10} /></a>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dashboard-empty-state">{error ? 'Quality evidence is unavailable.' : 'No open findings were returned.'}</p>
          )}
        </section>

        <section className="dashboard-stewardship-card">
          <header className="dashboard-card-heading">
            <div>
              <h2>Synchronization history</h2>
              <p>Latest recorded source operations</p>
            </div>
            <Link to="/data-sources" className="dashboard-view-all">
              View ledger <ArrowUpRight size={13} />
            </Link>
          </header>
          {loading ? (
            <p className="dashboard-empty-state">Loading synchronization history…</p>
          ) : syncHistory.length ? (
            <ol className="dashboard-sync-list">
              {syncHistory.slice(0, 4).map((entry) => (
                <li key={entry.sync_id}>
                  <span className={`dashboard-sync-mark ${entry.status === 'succeeded' ? 'dashboard-sync-success' : 'dashboard-sync-failed'}`} />
                  <div>
                    <h3>{entry.source_id} <span>· {entry.operation}</span></h3>
                    <p>{formatTime(entry.started_at)} · {entry.records_retrieved.toLocaleString()} retrieved · {entry.records_inserted.toLocaleString()} new</p>
                    {entry.error_message && <p className="dashboard-sync-error">{entry.error_message}</p>}
                  </div>
                  <span className="dashboard-sync-status">{entry.status}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="dashboard-empty-state">{error ? 'Synchronization history is unavailable.' : 'No synchronization attempts are recorded.'}</p>
          )}
        </section>
      </section>

      <footer className="dashboard-footer">
        <div>
          <LockKeyhole size={13} />
          <span>Participant records remain protected and require authorized imports.</span>
          <Link to="/participants">Access requirements <ArrowUpRight size={10} /></Link>
        </div>
        <span>Dashboard calculated {formatTime(dashboard?.calculatedAt)}</span>
      </footer>

    </div>
  );
}
