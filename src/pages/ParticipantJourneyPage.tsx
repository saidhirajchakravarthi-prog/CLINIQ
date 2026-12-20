import { useEffect, useState } from 'react';
import { Footprints } from 'lucide-react';
import { apiGet, apiMutateWithCsrf } from '../lib/api';

interface Participant {
  participant_id: string;
  study_id: string;
  cohort: string | null;
  status: string;
  enrollment_date: string | null;
}

interface Visit {
  visit_id: string;
  participant_id: string;
  study_id: string;
  visit_name: string;
  visit_number: number | null;
  status: string;
  scheduled_date: string | null;
  completed_date: string | null;
  notes: string | null;
}

interface LabObservation {
  lab_id: string;
  participant_id: string;
  test_name: string;
  value: number | null;
  unit: string | null;
  reference_range: string | null;
  flag: string | null;
  collected_at: string;
}

export function ParticipantJourneyPage() {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [visits, setVisits] = useState<Visit[]>([]);
  const [labs, setLabs] = useState<LabObservation[]>([]);
  const [visitForm, setVisitForm] = useState({ participantId: '', studyId: '', visitName: '', visitNumber: '1', status: 'Scheduled', scheduledDate: '' });
  const [labForm, setLabForm] = useState({ participantId: '', testName: '', value: '', unit: '', referenceRange: '', collectedAt: '' });

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      apiGet<{ participants: Participant[] }>('/participants', controller.signal),
      apiGet<{ visits: Visit[] }>('/participants/visits', controller.signal),
      apiGet<{ labs: LabObservation[] }>('/participants/labs', controller.signal),
    ])
      .then(([participantResponse, visitResponse, labResponse]) => {
        setParticipants(participantResponse.participants);
        setVisits(visitResponse.visits);
        setLabs(labResponse.labs);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Participant journey could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const createVisit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf('/participants/visits', 'POST', {
        participantId: visitForm.participantId,
        studyId: visitForm.studyId,
        visitName: visitForm.visitName,
        visitNumber: Number(visitForm.visitNumber),
        status: visitForm.status,
        scheduledDate: visitForm.scheduledDate || undefined,
      });
      setVisitForm({ participantId: '', studyId: '', visitName: '', visitNumber: '1', status: 'Scheduled', scheduledDate: '' });
      const response = await apiGet<{ visits: Visit[] }>('/participants/visits');
      setVisits(response.visits);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Visit could not be created.');
    }
  };

  const createLab = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf('/participants/labs', 'POST', {
        participantId: labForm.participantId,
        testName: labForm.testName,
        value: Number(labForm.value),
        unit: labForm.unit || undefined,
        referenceRange: labForm.referenceRange || undefined,
        collectedAt: labForm.collectedAt,
      });
      setLabForm({ participantId: '', testName: '', value: '', unit: '', referenceRange: '', collectedAt: '' });
      const response = await apiGet<{ labs: LabObservation[] }>('/participants/labs');
      setLabs(response.labs);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Laboratory observation could not be created.');
    }
  };

  return (
    <div className="module-workspace">
      <header className="module-workspace-heading">
        <div>
          <p className="page-eyebrow">Participant operations · protected timeline</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638]">Participant journey</h1>
        </div>
        <Footprints className="text-[#A98F67]" size={30} />
      </header>
      {error && <div role="alert" className="page-alert">{error}</div>}
      <section className="grid gap-5 xl:grid-cols-2">
        <form onSubmit={createVisit} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Create participant visit</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {([
              ['participantId', 'Participant ID'],
              ['studyId', 'Study ID'],
              ['visitName', 'Visit name'],
              ['visitNumber', 'Visit number'],
              ['scheduledDate', 'Scheduled date'],
            ] as const).map(([name, label]) => (
              <label key={name} className="text-[10px] font-semibold text-[#52675A]">
                {label}
                <input
                  type={name === 'scheduledDate' ? 'datetime-local' : name === 'visitNumber' ? 'number' : 'text'}
                  required
                  value={visitForm[name]}
                  onChange={(event) => setVisitForm((current) => ({ ...current, [name]: event.target.value }))}
                  className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
                />
              </label>
            ))}
            <label className="text-[10px] font-semibold text-[#52675A]">
              Status
              <select value={visitForm.status} onChange={(event) => setVisitForm((current) => ({ ...current, status: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
                <option>Scheduled</option>
                <option>Completed</option>
                <option>Overdue</option>
                <option>Missed</option>
              </select>
            </label>
          </div>
          <button type="submit" className="primary-action mt-4">Create visit</button>
        </form>
        <form onSubmit={createLab} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Record laboratory observation</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {([
              ['participantId', 'Participant ID'],
              ['testName', 'Test name'],
              ['value', 'Value'],
              ['unit', 'Unit'],
              ['referenceRange', 'Reference range'],
              ['collectedAt', 'Collected at'],
            ] as const).map(([name, label]) => (
              <label key={name} className="text-[10px] font-semibold text-[#52675A]">
                {label}
                <input
                  type={name === 'value' ? 'number' : name === 'collectedAt' ? 'datetime-local' : 'text'}
                  required={name !== 'unit' && name !== 'referenceRange'}
                  value={labForm[name]}
                  onChange={(event) => setLabForm((current) => ({ ...current, [name]: event.target.value }))}
                  className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
                />
              </label>
            ))}
          </div>
          <button type="submit" className="primary-action mt-4">Record laboratory test</button>
        </form>
      </section>
      <section className="rounded-xl border border-[#E6E5DE] bg-white">
        <div className="border-b border-[#E6E5DE] px-5 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Authorized participants</p>
          <h2 className="mt-1 text-sm font-semibold text-[#244638]">{participants.length} records</h2>
        </div>
        {loading ? <p className="px-5 py-8 text-xs text-[#78847C]">Loading…</p> : (
          <div className="divide-y divide-[#E6E5DE]">
            {participants.map((participant) => (
              <article key={participant.participant_id} className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto]">
                <div>
                  <p className="text-xs font-semibold text-[#26332C]">{participant.participant_id}</p>
                  <p className="mt-1 text-[10px] text-[#78847C]">{participant.study_id} · {participant.cohort || 'No cohort'} · {participant.enrollment_date || 'Enrollment date unavailable'}</p>
                </div>
                <span className="text-[10px] font-semibold uppercase text-[#64816C]">{participant.status}</span>
              </article>
            ))}
            {!participants.length && <p className="px-5 py-8 text-xs text-[#78847C]">No participant timeline records are available in your study scope.</p>}
          </div>
        )}
      </section>
      <section className="grid gap-5 xl:grid-cols-2">
        <div className="rounded-xl border border-[#E6E5DE] bg-white">
          <div className="border-b border-[#E6E5DE] px-5 py-4">
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Visit timeline</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">{visits.length} visits</h2>
          </div>
          <div className="divide-y divide-[#E6E5DE]">
            {visits.map((visit) => (
              <article key={visit.visit_id} className="px-5 py-4">
                <p className="text-xs font-semibold text-[#26332C]">{visit.visit_name}</p>
                <p className="mt-1 text-[10px] text-[#78847C]">{visit.participant_id} · {visit.study_id} · {visit.status}</p>
              </article>
            ))}
            {!visits.length && <p className="px-5 py-8 text-xs text-[#78847C]">No visits are recorded.</p>}
          </div>
        </div>
        <div className="rounded-xl border border-[#E6E5DE] bg-white">
          <div className="border-b border-[#E6E5DE] px-5 py-4">
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Laboratory timeline</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">{labs.length} observations</h2>
          </div>
          <div className="divide-y divide-[#E6E5DE]">
            {labs.map((lab) => (
              <article key={lab.lab_id} className="px-5 py-4">
                <p className="text-xs font-semibold text-[#26332C]">{lab.test_name}</p>
                <p className="mt-1 text-[10px] text-[#78847C]">{lab.participant_id} · {lab.value ?? 'No value'} {lab.unit || ''} · {lab.collected_at}</p>
              </article>
            ))}
            {!labs.length && <p className="px-5 py-8 text-xs text-[#78847C]">No laboratory observations are recorded.</p>}
          </div>
        </div>
      </section>
    </div>
  );
}
