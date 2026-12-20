import { Menu, Search, LogOut, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiGet } from '../../lib/api';
import type { DataSource } from '../../lib/api';
import { useAuth } from '../../lib/useAuth';

interface HeaderProps {
  onMenuClick: () => void;
}

const publicSourceIds = new Set(['clinicaltrials_gov', 'pubmed_ncbi', 'tcia_imaging']);

export function Header({ onMenuClick }: HeaderProps) {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [apiAvailable, setApiAvailable] = useState<boolean | null>(null);
  const [sources, setSources] = useState<DataSource[]>([]);
  const [search, setSearch] = useState('');
  const [today] = useState(() => new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }));

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      apiGet<{ status: string }>('/health', controller.signal),
      apiGet<{ sources: DataSource[] }>('/data-sources', controller.signal),
    ])
      .then(([health, response]) => {
        setApiAvailable(health.status === 'healthy');
        setSources(response.sources);
      })
      .catch(() => {
        if (!controller.signal.aborted) setApiAvailable(false);
      });
    return () => controller.abort();
  }, []);

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = search.trim();
    if (term) navigate(`/clinical-trials?q=${encodeURIComponent(term)}`);
  }

  const publicSources = sources.filter((source) => publicSourceIds.has(source.id));
  const connected = publicSources.filter((source) => source.status === 'Connected').length;
  const latestSync = publicSources
    .map((source) => source.last_sync)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => right.localeCompare(left))[0];

  return (
    <header className="workspace-header">
      <button
        type="button"
        onClick={onMenuClick}
        className="workspace-menu-button"
        aria-label="Open navigation"
      >
        <Menu size={19} />
      </button>

      <form className="workspace-global-search" onSubmit={submitSearch} role="search">
        <Search size={17} aria-hidden="true" />
        <label className="sr-only" htmlFor="workspace-trial-search">Search public clinical studies</label>
        <input
          id="workspace-trial-search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search public studies by title, condition, or identifier…"
        />
        <button type="submit" disabled={!search.trim()} aria-label="Search public studies">
          <Search size={15} />
        </button>
      </form>

      <div className="workspace-header-status">
        <span className={`workspace-api-indicator ${apiAvailable === false ? 'workspace-api-offline' : ''}`} aria-hidden="true" />
        <div>
          <strong>
            {apiAvailable === null
              ? 'Checking public sources'
              : apiAvailable
                ? `${connected}/${publicSources.length || '—'} public sources connected`
                : 'CLINIQ API unavailable'}
          </strong>
          <span>{latestSync ? `Latest success · ${new Date(latestSync).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Source state from CLINIQ API'}</span>
        </div>
      </div>

      <div className="workspace-identity">
        <div className="workspace-user">
          <User size={17} aria-hidden="true" />
          <div>
            <strong>{user?.name || 'Research workspace'}</strong>
            <span>{user?.email || 'Identity not configured'}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="workspace-logout-button"
          aria-label="Sign out"
        >
          <LogOut size={15} aria-hidden="true" />
          <span>Sign out</span>
        </button>
        <span className="workspace-header-date">{today}</span>
      </div>
    </header>
  );
}
