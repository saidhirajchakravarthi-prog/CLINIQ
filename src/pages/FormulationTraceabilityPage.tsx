/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useState } from 'react';
import { FlaskConical, Link2 } from 'lucide-react';
import { apiGet, apiMutateWithCsrf } from '../lib/api';

interface Formulation {
  formulation_id: string;
  study_id: string | null;
  name: string;
  description: string | null;
  ingredients_json: string;
  preparation_method: string | null;
  potency: string | null;
  status: string;
}

interface Batch {
  batch_id: string;
  formulation_id: string;
  lot_number: string;
  manufacturing_date: string | null;
  expiry_date: string | null;
  quality_certificate: string | null;
  status: string;
  storage_conditions: string | null;
}

interface Administration {
  administration_id: string;
  participant_id: string;
  study_id: string;
  visit_id: string | null;
  batch_id: string;
  dose: string | null;
  route: string | null;
  administered_at: string;
  administered_by: string | null;
  lot_number: string;
  formulation_name: string;
}

export function FormulationTraceabilityPage() {
  const [formulations, setFormulations] = useState<Formulation[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [administrations, setAdministrations] = useState<Administration[]>([]);
  const [expiryAlerts, setExpiryAlerts] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formulationName, setFormulationName] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [selectedFormulation, setSelectedFormulation] = useState('');
  const [administration, setAdministration] = useState({
    participantId: '',
    studyId: '',
    visitId: '',
    batchId: '',
    dose: '',
    route: '',
    administeredAt: '',
  });
  const [provenance, setProvenance] = useState({ batchId: '', ingredientName: '', supplierName: '', sourceLocation: '', traceabilityId: '', certificateReference: '' });
  const [quality, setQuality] = useState({ batchId: '', eventType: '', status: '', evidenceReference: '' });
  const [comparisonIds, setComparisonIds] = useState('');
  const [comparison, setComparison] = useState<{ formulations: Array<{ name: string; ingredients: unknown[] }>; sharedIngredients: string[] } | null>(null);
  const refresh = async () => {
    try {
      const [formulationResponse, batchResponse, traceResponse, expiryResponse] = await Promise.all([
        apiGet<{ formulations: Formulation[] }>('/formulations'),
        apiGet<{ batches: Batch[] }>('/batch-lots'),
        apiGet<{ administrations: Administration[] }>('/formulation-batch-traceability'),
        apiGet<{ alerts: Batch[] }>('/batch-lots/expiry?days=90'),
      ]);
      setFormulations(formulationResponse.formulations);
      setBatches(batchResponse.batches);
      setAdministrations(traceResponse.administrations);
      setExpiryAlerts(expiryResponse.alerts);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Traceability records could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const createFormulation = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf('/formulations', 'POST', { name: formulationName, baseIngredients: [] });
      setFormulationName('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Formulation could not be created.');
    }
  };

  const createBatch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFormulation) return;
    try {
      await apiMutateWithCsrf('/batch-lots', 'POST', { formulationId: selectedFormulation, lotNumber });
      setLotNumber('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Batch lot could not be created.');
    }
  };

  const recordAdministration = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf('/formulation-batch-traceability', 'POST', administration);
      setAdministration({ participantId: '', studyId: '', visitId: '', batchId: '', dose: '', route: '', administeredAt: '' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Participant administration could not be recorded.');
    }
  };

  const recordProvenance = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf('/batch-lots/provenance', 'POST', provenance);
      setProvenance({ batchId: '', ingredientName: '', supplierName: '', sourceLocation: '', traceabilityId: '', certificateReference: '' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ingredient provenance could not be recorded.');
    }
  };

  const recordQuality = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf(`/batch-lots/${encodeURIComponent(quality.batchId)}`, 'PATCH', {
        qualityEvent: {
          eventType: quality.eventType,
          status: quality.status,
          evidenceReference: quality.evidenceReference,
        },
      });
      setQuality({ batchId: '', eventType: '', status: '', evidenceReference: '' });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Batch quality event could not be recorded.');
    }
  };

  const compareFormulations = async (event: React.FormEvent) => {
    event.preventDefault();
    const ids = comparisonIds
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .join(',');
    if (!ids) return;
    try {
      const response = await apiGet<{ formulations: Array<{ name: string; ingredients: unknown[] }>; sharedIngredients: string[] }>(
        `/formulations/compare?ids=${encodeURIComponent(ids)}`,
      );
      setComparison(response);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Formulation comparison could not be loaded.');
    }
  };

  return (
    <div className="module-workspace">
      <header className="module-workspace-heading">
        <div>
          <p className="page-eyebrow">Ayurveda operations · formulation traceability</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638]">Formulations & batch traceability</h1>
        </div>
        <FlaskConical className="text-[#A98F67]" size={30} />
      </header>
      {error && <div role="alert" className="page-alert">{error}</div>}

      {expiryAlerts.length > 0 && (
        <section className="mb-5 rounded-xl border border-[#D6C4A5] bg-[#FBF8F1] p-5">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#A98F67]">Expiry alerts · next 90 days</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {expiryAlerts.map((batch) => (
              <span key={batch.batch_id} className="rounded-full border border-[#D6C4A5] bg-white px-3 py-1.5 text-[10px] text-[#52675A]">
                {batch.lot_number} · expires {batch.expiry_date}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="grid gap-5 xl:grid-cols-3">
        <form onSubmit={createFormulation} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">New formulation</h2>
          <label className="mt-4 block text-[10px] font-semibold text-[#52675A]">
            Name
            <input required value={formulationName} onChange={(event) => setFormulationName(event.target.value)} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
          <button type="submit" className="primary-action mt-4 w-full justify-center">Create formulation</button>
        </form>

        <form onSubmit={createBatch} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Register batch lot</h2>
          <label className="mt-4 block text-[10px] font-semibold text-[#52675A]">
            Formulation
            <select required value={selectedFormulation} onChange={(event) => setSelectedFormulation(event.target.value)} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
              <option value="">Select formulation</option>
              {formulations.map((item) => <option key={item.formulation_id} value={item.formulation_id}>{item.name}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-[10px] font-semibold text-[#52675A]">
            Lot number
            <input required value={lotNumber} onChange={(event) => setLotNumber(event.target.value)} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
          <button type="submit" className="primary-action mt-4 w-full justify-center">Register lot</button>
        </form>

        <form onSubmit={recordAdministration} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <div className="flex items-center gap-2 text-[#64816C]"><Link2 size={16} /><h2 className="text-sm font-semibold">Record participant exposure</h2></div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {([
              ['participantId', 'Participant ID'],
              ['studyId', 'Study ID'],
              ['visitId', 'Visit ID (optional)'],
              ['dose', 'Dose'],
              ['route', 'Route'],
              ['administeredAt', 'Administered at'],
            ] as const).map(([name, label]) => (
              <label key={name} className="text-[10px] font-semibold text-[#52675A]">
                {label}
                <input
                  type={name === 'administeredAt' ? 'datetime-local' : 'text'}
                  required={name !== 'visitId'}
                  value={administration[name]}
                  onChange={(event) => setAdministration((current) => ({ ...current, [name]: event.target.value }))}
                  className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
                />
              </label>
            ))}
            <label className="text-[10px] font-semibold text-[#52675A] sm:col-span-2">
              Batch lot
              <select required value={administration.batchId} onChange={(event) => setAdministration((current) => ({ ...current, batchId: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
                <option value="">Select batch lot</option>
                {batches.map((batch) => <option key={batch.batch_id} value={batch.batch_id}>{batch.lot_number}</option>)}
              </select>
            </label>
          </div>
          <button type="submit" className="primary-action mt-4 w-full justify-center">Link exposure</button>
        </form>
      </section>

      <section className="mt-5 rounded-xl border border-[#E6E5DE] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#244638]">Composition comparison</h2>
        <form onSubmit={compareFormulations} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-64 flex-1 text-[10px] font-semibold text-[#52675A]">
            Formulation IDs, comma separated
            <input
              value={comparisonIds}
              onChange={(event) => setComparisonIds(event.target.value)}
              className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs"
              placeholder="FORM-1, FORM-2"
            />
          </label>
          <button type="submit" className="primary-action">Compare compositions</button>
        </form>
        {comparison && (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {comparison.formulations.map((formulation) => (
              <article key={formulation.name} className="rounded-lg border border-[#E6E5DE] p-3">
                <p className="text-xs font-semibold text-[#26332C]">{formulation.name}</p>
                <p className="mt-1 text-[10px] text-[#78847C]">{formulation.ingredients.length} listed ingredients</p>
              </article>
            ))}
            <p className="text-[10px] text-[#52675A] md:col-span-2">
              Shared ingredients: {comparison.sharedIngredients.join(', ') || 'None'}
            </p>
          </div>
        )}
      </section>

      <section className="mt-5 grid gap-5 xl:grid-cols-2">
        <form onSubmit={recordProvenance} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Ingredient provenance</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="text-[10px] font-semibold text-[#52675A] md:col-span-2">
              Batch lot
              <select required value={provenance.batchId} onChange={(event) => setProvenance((current) => ({ ...current, batchId: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
                <option value="">Select batch lot</option>
                {batches.map((batch) => <option key={batch.batch_id} value={batch.batch_id}>{batch.lot_number}</option>)}
              </select>
            </label>
            {([
              ['ingredientName', 'Ingredient name'],
              ['supplierName', 'Supplier'],
              ['sourceLocation', 'Source location'],
              ['traceabilityId', 'Traceability ID'],
              ['certificateReference', 'Certificate reference'],
            ] as const).map(([name, label]) => (
              <label key={name} className="text-[10px] font-semibold text-[#52675A]">
                {label}
                <input required={name === 'ingredientName'} value={provenance[name]} onChange={(event) => setProvenance((current) => ({ ...current, [name]: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
              </label>
            ))}
          </div>
          <button type="submit" className="primary-action mt-4">Record provenance</button>
        </form>

        <form onSubmit={recordQuality} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Batch quality event</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="text-[10px] font-semibold text-[#52675A] md:col-span-2">
              Batch lot
              <select required value={quality.batchId} onChange={(event) => setQuality((current) => ({ ...current, batchId: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
                <option value="">Select batch lot</option>
                {batches.map((batch) => <option key={batch.batch_id} value={batch.batch_id}>{batch.lot_number}</option>)}
              </select>
            </label>
            <label className="text-[10px] font-semibold text-[#52675A]">
              Event type
              <input required value={quality.eventType} onChange={(event) => setQuality((current) => ({ ...current, eventType: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
            </label>
            <label className="text-[10px] font-semibold text-[#52675A]">
              Status
              <select required value={quality.status} onChange={(event) => setQuality((current) => ({ ...current, status: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs">
                <option value="">Select status</option>
                <option value="pending">Pending</option>
                <option value="passed">Passed</option>
                <option value="failed">Failed</option>
              </select>
            </label>
            <label className="text-[10px] font-semibold text-[#52675A] md:col-span-2">
              Evidence reference
              <input value={quality.evidenceReference} onChange={(event) => setQuality((current) => ({ ...current, evidenceReference: event.target.value }))} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
            </label>
          </div>
          <button type="submit" className="primary-action mt-4">Record quality event</button>
        </form>
      </section>

      <section className="mt-5 grid gap-5 xl:grid-cols-2">
        <div className="rounded-xl border border-[#E6E5DE] bg-white">
          <div className="border-b border-[#E6E5DE] px-5 py-4"><h2 className="text-sm font-semibold text-[#244638]">Registered formulations & batches</h2></div>
          {loading ? <p className="px-5 py-8 text-xs text-[#78847C]">Loading…</p> : (
            <div className="divide-y divide-[#E6E5DE]">
              {formulations.map((item) => (
                <article key={item.formulation_id} className="px-5 py-4">
                  <p className="text-xs font-semibold text-[#26332C]">{item.name}</p>
                  <p className="mt-1 text-[10px] text-[#78847C]">{batches.filter((batch) => batch.formulation_id === item.formulation_id).map((batch) => batch.lot_number).join(', ') || 'No batch lots registered'}</p>
                </article>
              ))}
              {!formulations.length && <p className="px-5 py-8 text-xs text-[#78847C]">No formulations are registered.</p>}
            </div>
          )}
        </div>
        <div className="rounded-xl border border-[#E6E5DE] bg-white">
          <div className="border-b border-[#E6E5DE] px-5 py-4"><h2 className="text-sm font-semibold text-[#244638]">Participant administration trace</h2></div>
          {loading ? <p className="px-5 py-8 text-xs text-[#78847C]">Loading…</p> : (
            <div className="divide-y divide-[#E6E5DE]">
              {administrations.map((item) => (
                <article key={item.administration_id} className="px-5 py-4">
                  <p className="text-xs font-semibold text-[#26332C]">{item.participant_id} · {item.formulation_name}</p>
                  <p className="mt-1 text-[10px] text-[#78847C]">Lot {item.lot_number} · {item.visit_id || 'No visit linked'} · {item.administered_at}</p>
                </article>
              ))}
              {!administrations.length && <p className="px-5 py-8 text-xs text-[#78847C]">No dose administrations are recorded.</p>}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
