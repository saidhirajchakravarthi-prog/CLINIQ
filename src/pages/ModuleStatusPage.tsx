import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  Database,
  FileStack,
  Network,
  Route,
  ScanSearch,
  Settings2,
  ShieldAlert,
  UserRoundCog,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiGet } from '../lib/api';
import type { DataSource } from '../lib/api';

type ModuleKey =
  | 'researchSites'
  | 'participantJourney'
  | 'edc'
  | 'safety'
  | 'documents'
  | 'standards'
  | 'regulatory'
  | 'users'
  | 'settings';

interface ModuleDefinition {
  eyebrow: string;
  title: string;
  introduction: string;
  emptyTitle: string;
  boundary: string;
  requirementsTitle: string;
  requirements: string[];
  sourceIds: string[];
  icon: LucideIcon;
  actionLabel: string;
  actionPath: string;
}

const definitions: Record<ModuleKey, ModuleDefinition> = {
  researchSites: {
    eyebrow: 'Site operations · authorized integrations',
    title: 'Research sites',
    introduction: 'Site details are available only from an authorized sponsor or clinical-site system.',
    emptyTitle: 'No research-site directory is connected.',
    boundary: 'ClinicalTrials.gov locations describe registry-listed study locations; they are not a verified operational site directory and are not represented here as such.',
    requirementsTitle: 'Site directory requirements',
    requirements: [
      'An approved source system and site-data agreement.',
      'A documented site identifier and provenance for each imported record.',
      'An authorization and access model appropriate to the imported data.',
    ],
    sourceIds: ['authorized_clinical_site'],
    icon: Building2,
    actionLabel: 'Review authorized integrations',
    actionPath: '/data-sources',
  },
  participantJourney: {
    eyebrow: 'Participant operations · protected records',
    title: 'Participant journey',
    introduction: 'A participant timeline requires authorized enrollment, visit, and event data from a connected study system.',
    emptyTitle: 'No participant timeline data is available.',
    boundary: 'No enrollment, visit completion, retention, or participant milestone metric is calculated without an authorized source record.',
    requirementsTitle: 'Timeline data requirements',
    requirements: [
      'Authorized participant and study identifiers.',
      'Imported visit or event dates with their source and retrieval timestamp.',
      'Consent, privacy, and role-based access controls before records are displayed.',
    ],
    sourceIds: ['authorized_clinical_site', 'fhir_r4_import'],
    icon: Route,
    actionLabel: 'Review participant access',
    actionPath: '/participants',
  },
  edc: {
    eyebrow: 'Clinical operations · data capture',
    title: 'EDC & data',
    introduction: 'Electronic data capture is not active in this workspace; no study form or submission service is connected.',
    emptyTitle: 'No EDC connector is configured.',
    boundary: 'CLINIQ does not create study forms, accept participant responses, or report query and completion metrics without a verified EDC integration.',
    requirementsTitle: 'EDC integration requirements',
    requirements: [
      'A verified EDC endpoint and study-specific data contract.',
      'Validated form definitions and role-controlled submission workflows.',
      'Audit and quality validation before operational data is shown.',
    ],
    sourceIds: ['edc_cdisc_engine', 'fhir_r4_import'],
    icon: Database,
    actionLabel: 'Review data-source status',
    actionPath: '/data-sources',
  },
  safety: {
    eyebrow: 'Safety operations · authorized event data',
    title: 'Safety & adverse events',
    introduction: 'Adverse-event records must come from an authorized clinical or pharmacovigilance source.',
    emptyTitle: 'No safety dataset is connected.',
    boundary: 'No case count, severity distribution, causality assessment, or safety signal is available in this workspace.',
    requirementsTitle: 'Safety data requirements',
    requirements: [
      'An authorized source for adverse-event and serious-adverse-event records.',
      'Source-defined terms, dates, status, and case identifiers.',
      'A validated review workflow; imported data alone is not a safety assessment.',
    ],
    sourceIds: ['authorized_clinical_site', 'fhir_r4_import'],
    icon: ShieldAlert,
    actionLabel: 'Review protected data access',
    actionPath: '/data-sources',
  },
  documents: {
    eyebrow: 'Study materials · source-controlled documents',
    title: 'Documents & protocols',
    introduction: 'Protocol and site-document browsing requires a connected, access-controlled document repository.',
    emptyTitle: 'No document repository is connected.',
    boundary: 'No protocols, approvals, or hospital documents are stored or presented as available in this workspace.',
    requirementsTitle: 'Document integration requirements',
    requirements: [
      'An approved document-management source and permission model.',
      'Document identifiers, versions, and retrieval provenance.',
      'Retention and access policies established by the responsible organization.',
    ],
    sourceIds: ['authorized_clinical_site'],
    icon: FileStack,
    actionLabel: 'Review integration status',
    actionPath: '/data-sources',
  },
  standards: {
    eyebrow: 'Data standards · FHIR R4 and CDISC',
    title: 'CDISC & FHIR',
    introduction: 'FHIR import is authorization-gated. No EDC/CDISC connector or full-profile validator is configured.',
    emptyTitle: 'No standards dataset has been imported.',
    boundary: 'The current FHIR checks are structural only. They do not certify conformance to a full FHIR profile or CDISC implementation guide.',
    requirementsTitle: 'Standards integration requirements',
    requirements: [
      'Authorized FHIR R4 JSON supplied by an approved client.',
      'A target profile and terminology validation policy.',
      'A configured EDC/CDISC source before ODM or study-form data can appear.',
    ],
    sourceIds: ['fhir_r4_import', 'edc_cdisc_engine'],
    icon: Network,
    actionLabel: 'Review FHIR and EDC source status',
    actionPath: '/data-sources',
  },
  regulatory: {
    eyebrow: 'Regulatory workspace · source documents',
    title: 'Regulatory center',
    introduction: 'Regulatory materials require a verified source and jurisdiction-specific review process.',
    emptyTitle: 'No regulatory document source is configured.',
    boundary: 'This module does not generate regulatory status, submission readiness, or compliance determinations.',
    requirementsTitle: 'Regulatory workspace requirements',
    requirements: [
      'Authoritative documents linked to their jurisdiction and source.',
      'Version and effective-date provenance.',
      'Qualified review before any regulatory interpretation is presented.',
    ],
    sourceIds: ['edc_cdisc_engine'],
    icon: ScanSearch,
    actionLabel: 'Review configured sources',
    actionPath: '/data-sources',
  },
  users: {
    eyebrow: 'Workspace administration · identity',
    title: 'Users & roles',
    introduction: 'No identity provider or user-directory integration is configured for this local workspace.',
    emptyTitle: 'User identity is not configured.',
    boundary: 'CLINIQ does not claim that access roles or organization membership are managed by this application.',
    requirementsTitle: 'Identity integration requirements',
    requirements: [
      'An approved identity provider and authentication flow.',
      'Defined organization roles and least-privilege access.',
      'Auditable identity lifecycle and account-management processes.',
    ],
    sourceIds: [],
    icon: UserRoundCog,
    actionLabel: 'Review audit events',
    actionPath: '/audit-trail',
  },
  settings: {
    eyebrow: 'Workspace administration · configuration',
    title: 'Settings',
    introduction: 'This view reports configured source states only; it does not expose credentials or secret environment values.',
    emptyTitle: 'No editable integration settings are available.',
    boundary: 'Credentials remain server-side. Connection state and operational source metadata are managed through the backend.',
    requirementsTitle: 'Configuration boundaries',
    requirements: [
      'Use server-side environment configuration for protected credentials.',
      'Never put clinical-data tokens in frontend variables or browser code.',
      'Verify source status after changing a connector or import configuration.',
    ],
    sourceIds: [],
    icon: Settings2,
    actionLabel: 'Open source control center',
    actionPath: '/data-sources',
  },
};

interface DataSourcesResponse {
  sources: DataSource[];
}

export function ModuleStatusPage({ module }: { module: ModuleKey }) {
  const definition = definitions[module];
  const Icon = definition.icon;
  const [sources, setSources] = useState<DataSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    apiGet<DataSourcesResponse>('/data-sources', controller.signal)
      .then((response) => setSources(response.sources))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Integration status could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const relatedSources = sources.filter((source) => definition.sourceIds.includes(source.id));
  const summary = module === 'users'
    ? 'Identity provider not configured'
    : module === 'settings'
      ? `${sources.length} backend source definitions`
      : relatedSources.length
        ? relatedSources.map((source) => source.status).join(' · ')
        : 'No source connection configured';

  return (
    <div className={`module-workspace module-${module}`}>
      <header className="module-workspace-heading">
        <div>
          <p className="page-eyebrow">{definition.eyebrow}</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">{definition.title}</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-[#78847C]">{definition.introduction}</p>
        </div>
        <div className="module-integration-state">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Current integration state</p>
          <p className="mt-2 text-sm font-semibold text-[#244638]">{loading ? 'Checking status…' : summary}</p>
          <p className="mt-2 text-[10px] leading-5 text-[#78847C]">Read from the CLINIQ data-source endpoint.</p>
        </div>
      </header>

      {error && <div role="alert" className="border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">{error}</div>}

      <section className="module-status-composition">
        <div className="module-status-hero">
          <div className="flex items-center gap-3 text-[#64816C]">
            <Icon size={18} />
            <p className="text-[9px] font-semibold uppercase tracking-[0.16em]">Module status</p>
          </div>
          <h2 className="display-heading mt-5 max-w-2xl text-3xl leading-tight text-[#244638] sm:text-4xl">
            {definition.emptyTitle}
          </h2>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-[#78847C]">{definition.boundary}</p>
          <Link to={definition.actionPath} className="primary-action mt-6">
            {definition.actionLabel} <ArrowUpRight size={13} />
          </Link>
        </div>

        <aside className="module-requirements">
          <p className="text-[9px] font-semibold uppercase tracking-[0.15em] text-[#64816C]">What is required</p>
          <h3 className="mt-2 text-sm font-semibold text-[#244638]">{definition.requirementsTitle}</h3>
          <ol className="mt-5 space-y-4">
            {definition.requirements.map((requirement, index) => (
              <li key={requirement} className="flex gap-3 border-t border-[#D8D8CF] pt-3">
                <span className="font-mono text-[10px] text-[#A98F67]">{String(index + 1).padStart(2, '0')}</span>
                <p className="text-xs leading-5 text-[#52675A]">{requirement}</p>
              </li>
            ))}
          </ol>
        </aside>
      </section>

      {module === 'settings' ? (
        <section className="module-source-registry">
          <div className="border-b border-[#E6E5DE] px-5 py-4">
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Read-only configuration</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">Backend source definitions</h2>
          </div>
          <div className="divide-y divide-[#E6E5DE]">
            {sources.map((source) => (
              <div key={source.id} className="grid gap-2 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div>
                  <p className="text-xs font-medium text-[#26332C]">{source.name}</p>
                  <p className="mt-1 text-[10px] text-[#78847C]">{source.id} · last success {source.last_sync || 'never'}</p>
                </div>
                <span className="text-[10px] font-semibold text-[#64816C]">{source.status}</span>
              </div>
            ))}
            {!loading && !sources.length && <p className="px-5 py-8 text-sm text-[#78847C]">No source definitions are available.</p>}
          </div>
        </section>
      ) : (
        <section className="module-source-registry">
          <div className="flex items-end justify-between border-b border-[#E6E5DE] px-5 py-4">
            <div>
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Source status</p>
              <h2 className="mt-1 text-sm font-semibold text-[#244638]">Related integrations</h2>
            </div>
            <Link to="/data-sources" className="text-[10px] font-semibold text-[#244638] hover:underline">All sources</Link>
          </div>
          {relatedSources.length ? (
            <div className="divide-y divide-[#E6E5DE]">
              {relatedSources.map((source) => (
                <div key={source.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div>
                    <p className="text-xs font-medium text-[#26332C]">{source.name}</p>
                    <p className="mt-1 text-[10px] text-[#78847C]">
                      {source.records_retrieved.toLocaleString()} stored · {source.records_validated.toLocaleString()} validated · {source.records_rejected.toLocaleString()} rejected · last success {source.last_sync || 'never'}
                    </p>
                    {source.error_message && <p className="mt-1 text-[10px] text-red-700">{source.error_message}</p>}
                  </div>
                  <span className="text-[10px] font-semibold text-[#64816C]">{loading ? 'Checking…' : source.status}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-5 py-7 text-sm text-[#78847C]">
              {loading ? 'Loading integration state…' : 'This module has no dedicated data-source integration configured.'}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
