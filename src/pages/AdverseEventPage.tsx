/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { apiGet, apiMutateWithCsrf } from '../lib/api';

interface AdverseEvent {
  ae_id: string;
  participant_id: string;
  study_id: string;
  term: string;
  severity: 'Mild' | 'Moderate' | 'Severe';
  is_serious: number;
  expectedness: 'Expected' | 'Unexpected' | null;
  outcome: string | null;
  reported_date: string;
}

export function AdverseEventPage() {
  const [events, setEvents] = useState<AdverseEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    participantId: '',
    studyId: '',
    term: '',
    severity: 'Mild',
    reportedDate: '',
  });
  const [followup, setFollowup] = useState({ aeId: '', followupAt: '', outcome: '', notes: '', evidenceReference: '' });

  const refresh = async () => {
    try {
      const response = await apiGet<{ adverseEvents: AdverseEvent[] }>('/safety/adverse-events');
      setEvents(response.adverseEvents);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Adverse events could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      await apiMutateWithCsrf('/safety/adverse-events', 'POST', form);
      setForm({ participantId: '', studyId: '', term: '', severity: 'Mild', reportedDate: '' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Adverse event could not be reported.');
    }
  };

  const submitFollowup = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf(
        `/safety/adverse-events/${encodeURIComponent(followup.aeId)}/followups`,
        'POST',
        followup,
      );
      setFollowup({ aeId: '', followupAt: '', outcome: '', notes: '', evidenceReference: '' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Adverse-event follow-up could not be recorded.');
    }
  };

  return (
    <div className="module-workspace">
      <header className="module-workspace-heading">
        <div>
          <p className="page-eyebrow">Safety operations · authorized event data</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638]">Safety & adverse events</h1>
        </div>
        <ShieldAlert className="text-[#A98F67]" size={30} />
      </header>

      {error && <div role="alert" className="page-alert">{error}</div>}
      <section className="grid gap-5 lg:grid-cols-[360px_1fr]">
        <form onSubmit={submit} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Report adverse event</h2>
          <div className="mt-4 space-y-3">
            {([
              ['participantId', 'Participant ID'],
              ['studyId', 'Study ID'],
              ['term', 'Event term'],
              ['reportedDate', 'Reported date'],
            ] as const).map(([name, label]) => (
              <label key={name} className="block text-[10px] font-semibold uppercase tracking-wide text-[#52675A]">
                {label}
                <input
                  type={name === 'reportedDate' ? 'datetime-local' : 'text'}
                  required
                  value={form[name]}
                  onChange={(event) => setForm((current) => ({ ...current, [name]: event.target.value }))}
                  className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs font-normal normal-case"
                />
              </label>
            ))}
            <label className="block text-[10px] font-semibold uppercase tracking-wide text-[#52675A]">
              Severity
              <select
                value={form.severity}
                onChange={(event) => setForm((current) => ({ ...current, severity: event.target.value }))}
                className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
              >
                <option>Mild</option>
                <option>Moderate</option>
                <option>Severe</option>
              </select>
            </label>
            <button type="submit" className="primary-action w-full justify-center">Submit report</button>
          </div>
        </form>

        <div className="rounded-xl border border-[#E6E5DE] bg-white">
          <div className="border-b border-[#E6E5DE] px-5 py-4">
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Authorized records</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">{events.length} adverse events</h2>
          </div>
          {loading ? (
            <p className="px-5 py-8 text-xs text-[#78847C]">Loading…</p>
          ) : events.length === 0 ? (
            <p className="px-5 py-8 text-xs text-[#78847C]">No adverse events are available in your study scope.</p>
          ) : (
            <div className="divide-y divide-[#E6E5DE]">
              {events.map((event) => (
                <article key={event.ae_id} className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto]">
                  <div>
                    <p className="text-xs font-semibold text-[#26332C]">{event.term}</p>
                    <p className="mt-1 text-[10px] text-[#78847C]">{event.participant_id} · {event.study_id} · {event.reported_date}</p>
                  </div>
                  <span className="text-[10px] font-semibold text-[#52675A]">{event.severity}{event.is_serious ? ' · Serious' : ''}</span>
                  <button
                    type="button"
                    className="secondary-action justify-self-start"
                    onClick={() => setFollowup((current) => ({ ...current, aeId: event.ae_id }))}
                  >
                    Record follow-up
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
      {followup.aeId && (
        <form onSubmit={submitFollowup} className="mt-5 rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Follow-up · {followup.aeId}</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="text-[10px] font-semibold text-[#52675A]">
              Follow-up date
              <input type="datetime-local" required value={followup.followupAt} onChange={(event) => setFollowup((current) => ({ ...current, followupAt: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
            </label>
            <label className="text-[10px] font-semibold text-[#52675A]">
              Outcome
              <input value={followup.outcome} onChange={(event) => setFollowup((current) => ({ ...current, outcome: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
            </label>
            <label className="text-[10px] font-semibold text-[#52675A] md:col-span-2">
              Notes
              <textarea value={followup.notes} onChange={(event) => setFollowup((current) => ({ ...current, notes: event.target.value }))} className="mt-1 min-h-20 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
            </label>
            <label className="text-[10px] font-semibold text-[#52675A] md:col-span-2">
              Evidence reference
              <input value={followup.evidenceReference} onChange={(event) => setFollowup((current) => ({ ...current, evidenceReference: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <button type="submit" className="primary-action">Save follow-up</button>
            <button type="button" className="secondary-action" onClick={() => setFollowup({ aeId: '', followupAt: '', outcome: '', notes: '', evidenceReference: '' })}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
