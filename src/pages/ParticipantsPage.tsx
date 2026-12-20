/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, apiGet, apiMutateWithCsrf } from '../lib/api';
import type {
  ConsentEvent,
  ConsentVersion,
  DataSource,
  ParticipantConsent,
  ParticipantRecord,
} from '../lib/api';

interface ParticipantResponse {
  participants: ParticipantRecord[];
  total: number;
  note?: string;
}

interface DataSourcesResponse {
  sources: DataSource[];
}

interface ConsentListResponse {
  consents: ParticipantConsent[];
  total: number;
}

interface ConsentTypesResponse {
  types: Array<{
    consent_type: string;
    current_document_version_id: string | null;
  }>;
}

interface ConsentVersionsResponse {
  versions: ConsentVersion[];
}

interface ConsentHistoryResponse {
  consent: ParticipantConsent;
  events: ConsentEvent[];
}

interface ConsentWorkspaceProps {
  participant: ParticipantRecord;
  onClose: () => void;
}

function ConsentWorkspace({ participant, onClose }: ConsentWorkspaceProps) {
  const [consents, setConsents] = useState<ParticipantConsent[]>([]);
  const [types, setTypes] = useState<ConsentTypesResponse['types']>([]);
  const [versions, setVersions] = useState<ConsentVersion[]>([]);
  const [history, setHistory] = useState<Record<string, ConsentEvent[]>>({});
  const [selectedType, setSelectedType] = useState('');
  const [evidenceReference, setEvidenceReference] = useState('');
  const [withdrawalReason, setWithdrawalReason] = useState('');
  const [consentAttested, setConsentAttested] = useState(false);
  const [withdrawalAttested, setWithdrawalAttested] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [consentResponse, typeResponse, versionResponse] = await Promise.all([
      apiGet<ConsentListResponse>(`/participants/${encodeURIComponent(participant.participant_id)}/consents`, signal),
      apiGet<ConsentTypesResponse>(`/consent/types?studyId=${encodeURIComponent(participant.study_id)}`, signal),
      apiGet<ConsentVersionsResponse>(`/consent/versions?studyId=${encodeURIComponent(participant.study_id)}`, signal),
    ]);
    setConsents(consentResponse.consents);
    setTypes(typeResponse.types);
    setVersions(versionResponse.versions);
    setSelectedType((current) => (
      typeResponse.types.some((type) => type.consent_type === current)
        ? current
        : typeResponse.types[0]?.consent_type || ''
    ));
  }, [participant.participant_id, participant.study_id]);

  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Consent records are unavailable.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  const currentVersions = versions.filter((version) => (
    version.approval_status === 'APPROVED'
    && version.current_document_version_id === version.document_version_id
  ));
  const selectedVersions = currentVersions.filter((version) => version.consent_type === selectedType);

  const createPending = async () => {
    const version = selectedVersions[0];
    if (!version) return;
    setSaving(true);
    setError('');
    try {
      await apiMutateWithCsrf(
        `/participants/${encodeURIComponent(participant.participant_id)}/consents`,
        'POST',
        { consentType: selectedType, documentVersionId: version.document_version_id },
      );
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The pending consent record could not be created.');
    } finally {
      setSaving(false);
    }
  };

  const recordExplicitConsent = async (consentId: string) => {
    setSaving(true);
    setError('');
    try {
      await apiMutateWithCsrf(`/consents/${encodeURIComponent(consentId)}/record`, 'POST', {
        explicitConsentAttested: consentAttested,
        evidenceReference: evidenceReference.trim(),
      });
      setEvidenceReference('');
      setConsentAttested(false);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The consent event could not be recorded.');
    } finally {
      setSaving(false);
    }
  };

  const withdrawConsent = async (consentId: string) => {
    setSaving(true);
    setError('');
    try {
      await apiMutateWithCsrf(`/consents/${encodeURIComponent(consentId)}/withdraw`, 'POST', {
        explicitWithdrawalAttested: withdrawalAttested,
        reason: withdrawalReason.trim() || undefined,
      });
      setWithdrawalReason('');
      setWithdrawalAttested(false);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The withdrawal could not be recorded.');
    } finally {
      setSaving(false);
    }
  };

  const toggleHistory = async (consentId: string) => {
    if (history[consentId]) {
      setHistory((current) => {
        const next = { ...current };
        delete next[consentId];
        return next;
      });
      return;
    }
    setError('');
    try {
      const response = await apiGet<ConsentHistoryResponse>(
        `/consents/${encodeURIComponent(consentId)}/history`,
      );
      setHistory((current) => ({ ...current, [consentId]: response.events }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Consent history is unavailable.');
    }
  };

  return (
    <section className="mt-5 rounded-xl border border-[#E6E5DE] bg-white shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E5DE] px-5 py-4">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Auditable consent lifecycle</p>
          <h3 className="mt-1 text-sm font-semibold text-[#244638]">
            {participant.participant_id} <span className="font-normal text-[#78847C]">· {participant.study_id}</span>
          </h3>
        </div>
        <button type="button" className="secondary-action" onClick={onClose}>Close</button>
      </header>

      <div className="space-y-5 p-5">
        {error && <div role="alert" className="page-alert">{error}</div>}
        {loading ? (
          <p role="status" className="text-xs text-[#78847C]">Loading consent history and approved versions…</p>
        ) : (
          <>
            <section className="rounded-lg border border-[#E6E5DE] bg-[#F7F5EF] p-4">
              <h4 className="text-xs font-semibold text-[#244638]">Start a pending consent record</h4>
              <p className="mt-1 text-[11px] leading-5 text-[#78847C]">
                Only a protocol-confirmed, approved current document version can be selected. A pending record is not evidence of consent.
              </p>
              {types.length === 0 ? (
                <p className="mt-3 text-xs text-[#78847C]">No consent type is configured for this study.</p>
              ) : (
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <label className="flex min-w-48 flex-col gap-1 text-[10px] font-semibold text-[#52675A]">
                    Consent type
                    <select
                      className="rounded-md border border-[#D8D8CF] bg-white px-3 py-2 text-xs text-[#26332C]"
                      value={selectedType}
                      onChange={(event) => setSelectedType(event.target.value)}
                    >
                      {types.map((type) => <option key={type.consent_type} value={type.consent_type}>{type.consent_type}</option>)}
                    </select>
                  </label>
                  <div className="min-w-52 flex-1 text-[10px] text-[#52675A]">
                    Approved current version
                    <p className="mt-2 text-xs text-[#26332C]">
                      {selectedVersions[0]
                        ? `${selectedVersions[0].document_title} · v${selectedVersions[0].document_version}`
                        : 'No approved current version'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="primary-action disabled:opacity-50"
                    disabled={saving || !selectedVersions[0]}
                    onClick={() => void createPending()}
                  >
                    Create pending record
                  </button>
                </div>
              )}
            </section>

            <section>
              <h4 className="text-xs font-semibold text-[#244638]">Consent history</h4>
              {consents.length === 0 ? (
                <p className="mt-3 rounded-lg border border-dashed border-[#D8D8CF] px-4 py-5 text-xs text-[#78847C]">
                  No consent records are available. Legacy participant consent fields are not treated as verified evidence.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-[#E6E5DE] rounded-lg border border-[#E6E5DE]">
                  {consents.map((consent) => (
                    <article key={consent.consent_id} className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold text-[#244638]">
                            {consent.consent_type} · {consent.document_title} v{consent.document_version}
                          </p>
                          <p className="mt-1 font-mono text-[9px] text-[#78847C]">
                            {consent.content_hash.slice(0, 16)}… · {consent.created_at}
                          </p>
                        </div>
                        <span className="rounded-full border border-[#D8D8CF] bg-[#F7F5EF] px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wide text-[#52675A]">
                          {(consent.status || 'Unknown').replace(/_/g, ' ')}
                        </span>
                      </div>

                      {consent.status === 'PENDING' && (
                        <div className="mt-4 grid gap-3 rounded-md bg-[#F7F5EF] p-3 md:grid-cols-[1fr_auto]">
                          <label className="flex flex-col gap-1 text-[10px] font-semibold text-[#52675A]">
                            Source evidence reference
                            <input
                              className="rounded-md border border-[#D8D8CF] bg-white px-3 py-2 text-xs"
                              value={evidenceReference}
                              onChange={(event) => setEvidenceReference(event.target.value)}
                              placeholder="Reference to the actual signed/source record"
                              maxLength={500}
                            />
                          </label>
                          <div className="flex flex-col justify-end gap-2">
                            <label className="flex items-center gap-2 text-[10px] text-[#52675A]">
                              <input type="checkbox" checked={consentAttested} onChange={(event) => setConsentAttested(event.target.checked)} />
                              I verified the explicit consent decision
                            </label>
                            <button
                              type="button"
                              className="primary-action disabled:opacity-50"
                              disabled={saving || !consentAttested || !evidenceReference.trim()}
                              onClick={() => void recordExplicitConsent(consent.consent_id)}
                            >
                              Record consent decision
                            </button>
                          </div>
                        </div>
                      )}

                      {consent.status && consent.status !== 'WITHDRAWN' && (
                        <div className="mt-3 flex flex-wrap items-end gap-3 rounded-md border border-[#E6E5DE] p-3">
                          <label className="flex min-w-48 flex-1 flex-col gap-1 text-[10px] font-semibold text-[#52675A]">
                            Withdrawal reason (optional)
                            <input
                              className="rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
                              value={withdrawalReason}
                              onChange={(event) => setWithdrawalReason(event.target.value)}
                              maxLength={1000}
                            />
                          </label>
                          <label className="flex items-center gap-2 text-[10px] text-[#52675A]">
                            <input type="checkbox" checked={withdrawalAttested} onChange={(event) => setWithdrawalAttested(event.target.checked)} />
                            I verified the withdrawal request
                          </label>
                          <button
                            type="button"
                            className="secondary-action disabled:opacity-50"
                            disabled={saving || !withdrawalAttested}
                            onClick={() => void withdrawConsent(consent.consent_id)}
                          >
                            Record withdrawal
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        className="mt-3 inline-flex items-center gap-1 text-[10px] font-semibold text-[#64816C]"
                        onClick={() => void toggleHistory(consent.consent_id)}
                      >
                        {history[consent.consent_id] ? 'Hide event history' : 'View event history'}
                        {history[consent.consent_id] ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                      {history[consent.consent_id] && (
                        <ol className="mt-2 space-y-2 border-l border-[#D6C4A5] pl-3">
                          {history[consent.consent_id].map((event) => (
                            <li key={event.event_id} className="text-[10px] leading-5 text-[#52675A]">
                              <strong>{event.event_type.replace(/_/g, ' ')}</strong> · {event.occurred_at}
                              {event.evidence_reference && <span className="block break-all text-[#78847C]">Evidence: {event.evidence_reference}</span>}
                              {event.reason && <span className="block text-[#78847C]">Reason: {event.reason}</span>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </section>
  );
}

export function ParticipantsPage() {
  const [participants, setParticipants] = useState<ParticipantRecord[]>([]);
  const [participantTotal, setParticipantTotal] = useState<number | null>(null);
  const [clinicalSource, setClinicalSource] = useState<DataSource | null>(null);
  const [fhirSource, setFhirSource] = useState<DataSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantRecord | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiGet<DataSourcesResponse>('/data-sources', signal)
      .then(({ sources }) => {
        setClinicalSource(sources.find((source) => source.id === 'authorized_clinical_site') || null);
        setFhirSource(sources.find((source) => source.id === 'fhir_r4_import') || null);
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) {
          setSourceError(cause instanceof Error ? cause.message : 'Integration status is unavailable.');
        }
      });
    apiGet<ParticipantResponse>('/participants', signal)
      .then((response) => {
        setParticipants(response.participants);
        setParticipantTotal(response.total);
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) {
          setError(cause instanceof ApiError ? cause : new ApiError('Authorized participant data is unavailable.', 0));
        }
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const hasAccessError = error?.status === 403;

  return (
    <div className="participant-workspace">
      <header className="participant-workspace-heading">
        <p className="page-eyebrow">Protected clinical workspace</p>
        <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Participant dossier</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#78847C]">
          Participant-level records require an authorized clinical-site or sponsor integration. Public registry data is kept separate.
        </p>
      </header>

      {loading ? (
        <div className="participant-loading-state">
          Verifying protected data access…
        </div>
      ) : error && !hasAccessError ? (
        <div role="alert" className="page-alert">
          {error.message}
        </div>
      ) : participants.length === 0 ? (
        <section className="participant-access-panel">
          <div className="participant-access-message">
            <div className="flex items-center gap-3 text-[#64816C]">
              <LockKeyhole size={18} />
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em]">
                {hasAccessError ? 'Authorization required' : 'No authorized records'}
              </p>
            </div>
            <h2 className="display-heading mt-5 max-w-xl text-3xl leading-tight text-[#244638] sm:text-4xl">
              {hasAccessError ? 'Clinical data remains protected by default.' : 'No participant dataset is connected.'}
            </h2>
            <p className="mt-4 max-w-2xl text-sm leading-6 text-[#78847C]">
              {hasAccessError
                ? 'The API denied this request because no authorized clinical-data credential was supplied. No participant details were returned or displayed.'
                : 'No authorized participant records have been imported. CLINIQ does not generate participant profiles, observations, imaging findings, or laboratory values.'}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/data-sources" className="primary-action">
                Review integrations <ArrowUpRight size={13} />
              </Link>
              <Link to="/audit-trail" className="secondary-action">
                View audit trail
              </Link>
            </div>
          </div>
          <aside className="participant-access-requirements">
            <div className="flex items-center gap-2 text-[#244638]">
              <ShieldCheck size={17} />
              <h3 className="text-sm font-semibold">Access prerequisites</h3>
            </div>
            <dl className="mt-5 space-y-4">
              {sourceError && (
                <p role="status" className="border-l-2 border-[#D6C4A5] bg-white px-3 py-2 text-[10px] leading-5 text-[#78847C]">
                  {sourceError}
                </p>
              )}
              <div className="border-t border-[#D8D8CF] pt-3">
                <dt className="text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Clinical-site gateway</dt>
                <dd className="mt-1 flex items-center justify-between gap-3 text-xs text-[#26332C]">
                  <span>{clinicalSource?.status || 'Status unavailable'}</span>
                  <span className="font-mono text-[#78847C]">{clinicalSource?.records_retrieved ?? '—'} records</span>
                </dd>
              </div>
              <div className="border-t border-[#D8D8CF] pt-3">
                <dt className="text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">FHIR R4 import</dt>
                <dd className="mt-1 flex items-center justify-between gap-3 text-xs text-[#26332C]">
                  <span>{fhirSource?.status || 'Status unavailable'}</span>
                  <span className="font-mono text-[#78847C]">{fhirSource?.records_retrieved ?? '—'} records</span>
                </dd>
              </div>
              <div className="border-t border-[#D8D8CF] pt-3">
                <dt className="text-[9px] font-semibold uppercase tracking-[0.13em] text-[#78847C]">Protected participant endpoint</dt>
                <dd className="mt-1 text-xs leading-5 text-[#52675A]">
                  {hasAccessError ? 'Access denied as expected; configure an authorized integration.' : 'Access is available to the configured client.'}
                </dd>
              </div>
            </dl>
            <p className="mt-5 text-[10px] leading-5 text-[#78847C]">
              Credentials must remain server-side or in an approved authenticated gateway. Do not put clinical-data tokens in browser code.
            </p>
          </aside>
        </section>
      ) : (
        <section className="participant-record-ledger">
          <div className="flex items-end justify-between border-b border-[#E6E5DE] px-5 py-4">
            <div>
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Authorized import</p>
              <h2 className="mt-1 text-sm font-semibold text-[#244638]">Participant records</h2>
            </div>
            <span className="font-mono text-xs text-[#78847C]">{participantTotal?.toLocaleString()} records</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead className="bg-[#F7F5EF] text-[9px] uppercase tracking-[0.12em] text-[#78847C]">
                <tr><th scope="col" className="px-4 py-3 font-semibold">Participant</th><th scope="col" className="px-4 py-3 font-semibold">Study</th><th scope="col" className="px-4 py-3 font-semibold">Status</th><th scope="col" className="px-4 py-3 font-semibold">Enrollment</th><th scope="col" className="px-4 py-3 text-right font-semibold">Consent</th></tr>
              </thead>
              <tbody className="divide-y divide-[#E6E5DE]">
                {participants.map((participant) => (
                  <tr key={participant.participant_id}>
                    <td className="px-4 py-3 font-mono text-xs text-[#26332C]">{participant.participant_id}</td>
                    <td className="px-4 py-3 text-xs text-[#26332C]">{participant.study_id}</td>
                    <td className="px-4 py-3 text-xs text-[#26332C]">{participant.status}</td>
                    <td className="px-4 py-3 text-xs text-[#78847C]">{participant.enrollment_date || 'Not reported'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        className="text-[10px] font-semibold text-[#64816C] hover:text-[#244638]"
                        onClick={() => setSelectedParticipant(participant)}
                      >
                        Consent history
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {selectedParticipant && (
        <ConsentWorkspace
          key={selectedParticipant.participant_id}
          participant={selectedParticipant}
          onClose={() => setSelectedParticipant(null)}
        />
      )}
    </div>
  );
}
