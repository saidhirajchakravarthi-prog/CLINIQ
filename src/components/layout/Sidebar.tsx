import {
  Activity,
  Archive,
  BookOpen,
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Database,
  FileText,
  FlaskConical,
  Footprints,
  Hospital,
  LayoutDashboard,
  LockKeyhole,
  ScanLine,
  Settings,
  ShieldCheck,
  Users,
  X,
  User,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { apiGet } from '../../lib/api';
import { useAuth } from '../../lib/useAuth';
import type { DataSource } from '../../lib/api';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}

interface NavGroup {
  label: string;
  items: { label: string; icon: ReactNode; to: string }[];
}

interface DataSourcesResponse {
  sources: DataSource[];
}

const publicSourceIds = new Set(['clinicaltrials_gov', 'pubmed_ncbi', 'tcia_imaging']);

const navGroups: NavGroup[] = [
  {
    label: 'Research',
    items: [
      { label: 'Dashboard', icon: <LayoutDashboard size={17} />, to: '/dashboard' },
      { label: 'Clinical Trials', icon: <FlaskConical size={17} />, to: '/clinical-trials' },
      { label: 'Publications', icon: <BookOpenCheck size={17} />, to: '/publications' },
      { label: 'Imaging', icon: <ScanLine size={17} />, to: '/imaging' },
      { label: 'Participants', icon: <Users size={17} />, to: '/participants' },
      { label: 'Research Sites', icon: <Hospital size={17} />, to: '/research-sites' },
    ],
  },
  {
    label: 'Study operations',
    items: [
      { label: 'Participant journey', icon: <Footprints size={17} />, to: '/participant-journey' },
      { label: 'Ayurveda formulations', icon: <FlaskConical size={17} />, to: '/formulations' },
      { label: 'EDC & data', icon: <Database size={17} />, to: '/edc' },
      { label: 'Safety', icon: <ShieldCheck size={17} />, to: '/safety' },
      { label: 'Protocol deviations', icon: <ClipboardList size={17} />, to: '/protocol-deviations' },
      { label: 'Documents', icon: <FileText size={17} />, to: '/documents' },
      { label: 'Regulatory', icon: <BookOpen size={17} />, to: '/regulatory' },
    ],
  },
  {
    label: 'Quality & governance',
    items: [
      { label: 'AI Intelligence', icon: <Activity size={17} />, to: '/ai-intelligence' },
      { label: 'CDISC & FHIR', icon: <ClipboardList size={17} />, to: '/cdisc-fhir' },
      { label: 'Data Sources', icon: <Database size={17} />, to: '/data-sources' },
      { label: 'Audit Trail', icon: <Archive size={17} />, to: '/audit-trail' },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { label: 'Users & roles', icon: <LockKeyhole size={17} />, to: '/users' },
      { label: 'Settings', icon: <Settings size={17} />, to: '/settings' },
    ],
  },
];

function relativeTime(value?: string) {
  if (!value) return 'No successful retrieval';
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return 'Time unavailable';
  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (minutes < 0) return 'Recently';
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export function Sidebar({ collapsed, onToggle, mobileOpen, onMobileClose }: SidebarProps) {
  const location = useLocation();
  const { user } = useAuth();
  const [sources, setSources] = useState<DataSource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(true);
  const [sourcesUnavailable, setSourcesUnavailable] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<DataSourcesResponse>('/data-sources', controller.signal)
      .then(({ sources: responseSources }) => {
        setSources(responseSources);
        setSourcesUnavailable(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSourcesUnavailable(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSourcesLoading(false);
      });
    return () => controller.abort();
  }, []);

  const publicSources = sources.filter((source) => publicSourceIds.has(source.id));
  const connectedCount = publicSources.filter((source) => source.status === 'Connected').length;
  const latestSync = publicSources
    .map((source) => source.last_sync)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => right.localeCompare(left))[0];

  return (
    <aside
      className={[
        'cliniq-sidebar fixed inset-y-0 left-0 z-50 flex flex-col text-white transition-[width,transform] duration-200 ease-out lg:static lg:translate-x-0',
        collapsed ? 'cliniq-sidebar-collapsed' : '',
        mobileOpen ? 'translate-x-0' : '-translate-x-full',
      ].join(' ')}
      aria-label="Main navigation"
    >
      <div className="sidebar-brand">
          <Link to="/" onClick={onMobileClose} className="sidebar-brand-link" aria-label="CLINIQ home">
          <svg viewBox="0 0 42 42" aria-hidden="true">
            <path d="M21 2.8 37.4 12.2v18.6L21 40.2 4.6 30.8V12.2L21 2.8Z" />
            <path d="m21 8.3 11.6 6.7v13.4L21 35.1 9.4 28.4V15L21 8.3Z" />
            <path d="M15.2 25.9V16.1L21 12.7l5.8 3.4v9.8L21 29.3l-5.8-3.4Z" />
            <circle cx="21" cy="21" r="2.6" />
          </svg>
          <span className="sidebar-brand-copy">
            <strong>CLINIQ</strong>
            <small>Clinical Research Intelligence</small>
          </span>
        </Link>
        <button type="button" onClick={onMobileClose} className="sidebar-close-button" aria-label="Close navigation">
          <X size={17} />
        </button>
      </div>

      <nav className="sidebar-navigation" aria-label="Workspace navigation">
        {navGroups.map((group) => (
          <section key={group.label} className="sidebar-nav-group">
            <h2>{group.label}</h2>
            <ul>
              {group.items.map((item) => {
                const active = location.pathname === item.to || location.pathname.startsWith(`${item.to}/`);
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      onClick={onMobileClose}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={`sidebar-nav-link ${active ? 'sidebar-nav-link-active' : ''}`}
                    >
                      <span className="sidebar-nav-icon">{item.icon}</span>
                      <span className="sidebar-nav-label">{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </nav>

      <div className="sidebar-footer">
        <Link to="/data-sources" onClick={onMobileClose} className="sidebar-source-summary">
          <strong>Connected sources</strong>
          <span className="sidebar-source-count">
            <i />
            {sourcesLoading
              ? 'Checking status…'
              : sourcesUnavailable
                ? 'Status unavailable'
                : `${connectedCount} / ${publicSources.length} public online`}
          </span>
          <small>{sourcesUnavailable ? 'Retry in Data Sources' : `Last sync: ${relativeTime(latestSync)}`}</small>
        </Link>
        <Link to="/data-sources" onClick={onMobileClose} className="sidebar-support-link">
          <CircleHelp size={15} />
          Integration support
          <ChevronRight size={14} />
        </Link>
        <button
          type="button"
          onClick={onToggle}
          className="sidebar-collapse-button"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronRight size={15} /> : <><ChevronLeft size={15} /><span>Collapse navigation</span></>}
        </button>
        <User size={17} aria-hidden="true" />
        <div>
          <strong>{user?.name || 'Research workspace'}</strong>
          <span>{user?.email || 'Identity not configured'}</span>
        </div>
      </div>
    </aside>
  );
}
