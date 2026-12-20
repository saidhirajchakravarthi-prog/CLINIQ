/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { apiGet, apiMutateWithCsrf } from '../lib/api';

interface ProtocolDeviation {
  deviation_id: string;
  study_id: string;
  participant_id: string;
  visit_id: string | null;
  description: string;
  severity: 'critical' | 'warning' | 'info';
  status: 'open' | 'resolved';
  reported_at: string;
  resolved_at: string | null;
  corrective_action: string | null;
}

export function ProtocolDeviationPage() {
  const [items, setItems] = useState<ProtocolDeviation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [report, setReport] = useState({
    studyId: '', participantId: '', visitId: '', description: '', severity: 'warning', reportedAt: '',
  });
  const [resolution, setResolution] = useState({ deviationId: '', correctiveAction: '', evidenceReference: '' });

  const refresh = async () => {
    try {
      const response = await apiGet<{ deviations: ProtocolDeviation[] }>('/protocol-deviations');
      setItems(response.deviations);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Protocol deviations could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const submitResolution = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf(
        `/protocol-deviations/${encodeURIComponent(resolution.deviationId)}`,
        'PATCH',
        { status: 'resolved', correctiveAction: resolution.correctiveAction, evidenceReference: resolution.evidenceReference },
      );
      setResolution({ deviationId: '', correctiveAction: '', evidenceReference: '' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Protocol deviation could not be resolved.');
    }
  };

  return (
    <div className="module-workspace">
      <header className="module-workspace-heading">
        <div>
          <p className="page-eyebrow">Clinical quality · controlled deviations</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638]">Protocol deviations</h1>
        </div>
        <ShieldAlert className="text-[#A98F67]" size={30} />
      </header>
      {error && <div role="alert" className="page-alert">{error}</div>}

      <form
        className="rounded-xl border border-[#E6E5DE] bg-white p-5"
        onSubmit={async (event) => {
          event.preventDefault();
          try {
            await apiMutateWithCsrf('/protocol-deviations', 'POST', {
              studyId: report.studyId,
              participantId: report.participantId,
              visitId: report.visitId || undefined,
              description: report.description,
              severity: report.severity,
              reportedAt: report.reportedAt,
            });
            setReport({ studyId: '', participantId: '', visitId: '', description: '', severity: 'warning', reportedAt: '' });
            await refresh();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Protocol deviation could not be reported.');
          }
        }}
      >
        <h2 className="text-sm font-semibold text-[#244638]">Report protocol deviation</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {([
            ['studyId', 'Study ID'],
            ['participantId', 'Participant ID'],
            ['visitId', 'Visit ID (optional)'],
            ['reportedAt', 'Reported date'],
          ] as const).map(([name, label]) => (
            <label key={name} className="text-[10px] font-semibold text-[#52675A]">
              {label}
              <input
                type={name === 'reportedAt' ? 'datetime-local' : 'text'}
                required={name !== 'visitId'}
                value={report[name]}
                onChange={(event) => setReport((current) => ({ ...current, [name]: event.target.value }))}
                className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
              />
            </label>
          ))}
          <label className="text-[10px] font-semibold text-[#52675A]">
            Severity
            <select value={report.severity} onChange={(event) => setReport((current) => ({ ...current, severity: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </select>
          </label>
          <label className="text-[10px] font-semibold text-[#52675A] md:col-span-2">
            Description
            <textarea required value={report.description} onChange={(event) => setReport((current) => ({ ...current, description: event.target.value }))} className="mt-1 min-h-20 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
        </div>
        <button type="submit" className="primary-action mt-4">Submit deviation</button>
      </form>

      <section className="mt-5 rounded-xl border border-[#E6E5DE] bg-white">
        <div className="border-b border-[#E6E5DE] px-5 py-4"><h2 className="text-sm font-semibold text-[#244638]">{items.length} deviations</h2></div>
        {loading ? <p className="px-5 py-8 text-xs text-[#78847C]">Loading…</p> : (
          <div className="divide-y divide-[#E6E5DE]">
            {items.map((item) => (
              <article key={item.deviation_id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#26332C]">{item.description}</p>
                    <p className="mt-1 text-[10px] text-[#78847C]">{item.participant_id} · {item.study_id} · {item.severity} · {item.reported_at}</p>
                  </div>
                  <span className="text-[10px] font-semibold uppercase text-[#64816C]">{item.status}</span>
                </div>
                {item.status === 'open' && (
                  <button type="button" className="secondary-action mt-3" onClick={() => setResolution({ deviationId: item.deviation_id, correctiveAction: '', evidenceReference: '' })}>Resolve</button>
                )}
              </article>
            ))}
            {!items.length && <p className="px-5 py-8 text-xs text-[#78847C]">No protocol deviations are available.</p>}
          </div>
        )}
      </section>

      {resolution.deviationId && (
        <form onSubmit={submitResolution} className="mt-5 rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Resolve {resolution.deviationId}</h2>
          <label className="mt-3 block text-[10px] font-semibold text-[#52675A]">
            Corrective action
            <textarea required value={resolution.correctiveAction} onChange={(event) => setResolution((current) => ({ ...current, correctiveAction: event.target.value }))} className="mt-1 min-h-20 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
          <label className="mt-3 block text-[10px] font-semibold text-[#52675A]">
            Evidence reference
            <input value={resolution.evidenceReference} onChange={(event) => setResolution((current) => ({ ...current, evidenceReference: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
          <div className="mt-4 flex gap-2">
            <button type="submit" className="primary-action">Resolve deviation</button>
            <button type="button" className="secondary-action" onClick={() => setResolution({ deviationId: '', correctiveAction: '', evidenceReference: '' })}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
