import {
  ArrowUpRight,
  BookOpen,
  FlaskConical,
  ScanLine,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { DataSource } from '../../lib/api';

const sourceIcons: Record<string, LucideIcon> = {
  clinicaltrials_gov: FlaskConical,
  pubmed_ncbi: BookOpen,
  tcia_imaging: ScanLine,
};

function relativeTime(value: string | null) {
  if (!value) return 'No successful retrieval';
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return 'Time unavailable';

  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (minutes < 0) return 'Recently retrieved';
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `Synced ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Synced ${hours}h ago`;
  return `Synced ${Math.floor(hours / 24)}d ago`;
}

function statusTone(status: string) {
  if (status === 'Connected' || status === 'Imported') return 'connected';
  if (status.toLowerCase().includes('sync')) return 'syncing';
  return 'pending';
}

export function DashboardSourcePanel({
  sources,
  loading,
  error,
}: {
  sources: DataSource[];
  loading: boolean;
  error?: string;
}) {
  const selectedSources = sources.filter((source) => sourceIcons[source.id]);

  return (
    <aside className="dashboard-source-panel" aria-labelledby="dashboard-source-title">
      <header className="dashboard-source-heading">
        <div>
          <p>LIVE INTEGRATIONS</p>
          <h2 id="dashboard-source-title">Data sources</h2>
        </div>
        <Link to="/data-sources" aria-label="View all data sources">
          <ArrowUpRight size={16} />
        </Link>
      </header>

      {error ? (
        <p role="alert" className="dashboard-source-message">{error}</p>
      ) : loading ? (
        <p className="dashboard-source-message">Checking source status…</p>
      ) : selectedSources.length ? (
        <ul className="dashboard-source-list">
          {selectedSources.map((source) => {
            const Icon = sourceIcons[source.id];
            const tone = statusTone(source.status);
            return (
              <li key={source.id} className="dashboard-source-row">
                <span className="dashboard-source-icon" aria-hidden="true">
                  <Icon size={14} strokeWidth={1.7} />
                </span>
                <span className="dashboard-source-name" title={source.name}>{source.name}</span>
                <span className={`dashboard-source-status dashboard-source-status-${tone}`}>
                  <span className="dashboard-source-dot" />
                  {source.status}
                </span>
                <span className="dashboard-source-time">{relativeTime(source.last_sync)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="dashboard-source-message">No source status was returned.</p>
      )}

      <Link to="/data-sources" className="dashboard-source-link">
        Source details <ArrowUpRight size={12} />
      </Link>
    </aside>
  );
}
