/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { apiGet, apiMutateWithCsrf } from '../lib/api';

interface ResearchSite {
  site_id: string;
  organization_id: string | null;
  study_id: string | null;
  name: string;
  site_code: string | null;
  status: string;
  principal_investigator: string | null;
  contact_email: string | null;
}

export function ResearchSitesPage() {
  const [sites, setSites] = useState<ResearchSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [studyId, setStudyId] = useState('');

  const refresh = async () => {
    try {
      const response = await apiGet<{ sites: ResearchSite[] }>('/sites');
      setSites(response.sites);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Research sites could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refresh(); }, []);

  const createSite = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiMutateWithCsrf('/sites', 'POST', { name: name.trim(), studyId: studyId.trim() || null });
      setName('');
      setStudyId('');
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Research site could not be created.');
    }
  };

  return (
    <div className="module-workspace">
      <header className="module-workspace-heading">
        <div>
          <p className="page-eyebrow">Site operations · authorized directory</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638]">Research sites</h1>
        </div>
        <Building2 className="text-[#A98F67]" size={30} />
      </header>
      {error && <div role="alert" className="page-alert">{error}</div>}
      <section className="grid gap-5 lg:grid-cols-[300px_1fr]">
        <form onSubmit={createSite} className="rounded-xl border border-[#E6E5DE] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#244638]">Add research site</h2>
          <label className="mt-4 block text-[10px] font-semibold text-[#52675A]">
            Site name
            <input required value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
          <label className="mt-3 block text-[10px] font-semibold text-[#52675A]">
            Study ID
            <input value={studyId} onChange={(event) => setStudyId(event.target.value)} className="mt-1 w-full rounded-md border border-[#D8D8CF] px-3 py-2 text-xs" />
          </label>
          <button type="submit" className="primary-action mt-4 w-full justify-center">Create site</button>
        </form>
        <div className="rounded-xl border border-[#E6E5DE] bg-white">
          <div className="border-b border-[#E6E5DE] px-5 py-4">
            <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Authorized directory</p>
            <h2 className="mt-1 text-sm font-semibold text-[#244638]">{sites.length} sites</h2>
          </div>
          {loading ? <p className="px-5 py-8 text-xs text-[#78847C]">Loading…</p> : (
            <div className="divide-y divide-[#E6E5DE]">
              {sites.map((site) => (
                <article key={site.site_id} className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto]">
                  <div>
                    <p className="text-xs font-semibold text-[#26332C]">{site.name}</p>
                    <p className="mt-1 text-[10px] text-[#78847C]">{site.site_code || site.site_id} · {site.study_id || 'Study not assigned'}</p>
                  </div>
                  <span className="text-[10px] font-semibold uppercase text-[#64816C]">{site.status}</span>
                </article>
              ))}
              {!sites.length && <p className="px-5 py-8 text-xs text-[#78847C]">No authorized research sites are available.</p>}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
