import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Database,
  LoaderCircle,
  RefreshCw,
  ScanLine,
  Search,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import type { DashboardResponse, ImagingCollection, ImagingSeries } from '../lib/api';

interface CollectionResponse {
  collections: ImagingCollection[];
  seriesOnlyCollectionIds?: string[];
}

interface SeriesResponse {
  series: ImagingSeries[];
}

export function ImagingPage() {
  const [collections, setCollections] = useState<ImagingCollection[]>([]);
  const [seriesOnlyCollectionIds, setSeriesOnlyCollectionIds] = useState<string[]>([]);
  const [selectedCollection, setSelectedCollection] = useState('');
  const [series, setSeries] = useState<ImagingSeries[]>([]);
  const [seriesTotal, setSeriesTotal] = useState<number | null>(null);
  const [collectionSearch, setCollectionSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      apiGet<CollectionResponse>('/imaging/collections', controller.signal),
      apiGet<DashboardResponse>('/dashboard/stats', controller.signal),
    ])
      .then(([collectionResponse, dashboard]) => {
        setCollections(collectionResponse.collections);
        setSeriesOnlyCollectionIds(collectionResponse.seriesOnlyCollectionIds || []);
        setSeriesTotal(dashboard.metrics.imagingSeriesRetrieved);
        const firstCollection = collectionResponse.collections[0]?.collection_id || '';
        if (firstCollection) setSeriesLoading(true);
        setSelectedCollection((current) => current || firstCollection);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'TCIA metadata could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!selectedCollection) return;
    const controller = new AbortController();
    apiGet<SeriesResponse>(
      `/imaging/series?collection=${encodeURIComponent(selectedCollection)}`,
      controller.signal,
    )
      .then((response) => setSeries(response.series))
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setSeries([]);
          setError(cause instanceof Error ? cause.message : 'Series metadata could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSeriesLoading(false);
      });
    return () => controller.abort();
  }, [selectedCollection, reload]);

  async function syncTcia() {
    setSyncing(true);
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const result = await apiPost<{
        collectionsSynced: number;
        collectionsInserted: number;
        collectionsUpdated: number;
        seriesRetrieved: number;
        seriesInserted: number;
        seriesUpdated: number;
      }>('/data-sources/tcia_imaging/sync?limit=10&seriesLimit=10');
      setMessage(
        `TCIA returned ${result.collectionsSynced} collections and ${result.seriesRetrieved} series; ${result.collectionsInserted + result.seriesInserted} new records and ${result.collectionsUpdated + result.seriesUpdated} refreshed records.`,
      );
      setSeriesLoading(true);
      setReload((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'TCIA synchronization failed.');
      setLoading(false);
    } finally {
      setSyncing(false);
    }
  }

  const selected = collections.find((collection) => collection.collection_id === selectedCollection);
  const filteredCollections = useMemo(() => {
    const query = collectionSearch.trim().toLowerCase();
    return query
      ? collections.filter((collection) => collection.collection_name.toLowerCase().includes(query))
      : collections;
  }, [collectionSearch, collections]);
  const filteredSeriesOnlyCollectionIds = useMemo(() => {
    const query = collectionSearch.trim().toLowerCase();
    return query
      ? seriesOnlyCollectionIds.filter((collectionId) => collectionId.toLowerCase().includes(query))
      : seriesOnlyCollectionIds;
  }, [collectionSearch, seriesOnlyCollectionIds]);
  const seriesModalities = useMemo(
    () => [...new Set(series.map((item) => item.modality).filter((value): value is string => Boolean(value)))],
    [series],
  );

  return (
    <div className="imaging-workspace">
      <header className="imaging-workspace-heading">
        <div>
          <p className="page-eyebrow">Imaging research · The Cancer Imaging Archive</p>
          <h1 className="display-heading mt-2 text-4xl text-[#244638] sm:text-5xl">Imaging explorer</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#78847C]">
            Browse public collection and DICOM series metadata. This workspace does not render diagnostic images.
          </p>
        </div>
        <button
          type="button"
          onClick={syncTcia}
          disabled={syncing}
          className="primary-action"
        >
          {syncing ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          Retrieve small TCIA batch
        </button>
      </header>

      <section className="imaging-metadata-summary">
        <div className="bg-white px-4 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Collections</p>
          <p className="display-heading mt-2 text-3xl text-[#244638]">{loading ? '—' : collections.length.toLocaleString()}</p>
          <p className="mt-2 text-[10px] text-[#78847C]">Stored TCIA collection names · TCIA</p>
        </div>
        <div className="bg-white px-4 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Indexed series</p>
          <p className="display-heading mt-2 text-3xl text-[#244638]">{loading ? '—' : seriesTotal?.toLocaleString() ?? 'Unavailable'}</p>
          <p className="mt-2 text-[10px] text-[#78847C]">Stored series metadata · TCIA</p>
        </div>
        <div className="bg-white px-4 py-4">
          <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#78847C]">Selected collection</p>
          <p className="mt-3 truncate text-sm font-semibold text-[#244638]">{selected?.collection_name || (loading ? 'Loading…' : 'No collection selected')}</p>
          <p className="mt-2 text-[10px] text-[#78847C]">
            {seriesLoading ? 'Retrieving series…' : `${series.length} series returned for this selection`}
          </p>
        </div>
      </section>

      {error && (
        <div role="alert" className="flex items-center justify-between border-l-2 border-red-700 bg-white px-4 py-3 text-sm text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => { setError(''); setLoading(true); setReload((value) => value + 1); }} className="font-semibold underline">Retry</button>
        </div>
      )}
      {message && <p role="status" className="border-l-2 border-[#64816C] bg-white px-4 py-3 text-xs text-[#244638]">{message}</p>}

      <section className="imaging-explorer-layout">
        <aside className="imaging-collection-browser">
          <div className="border-b border-[#E6E5DE] px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Public archive</p>
                <h2 className="mt-1 text-sm font-semibold text-[#244638]">Collections</h2>
              </div>
              <span className="text-right font-mono text-[10px] text-[#78847C]">
                {collections.length}
                {seriesOnlyCollectionIds.length > 0 && ` · ${seriesOnlyCollectionIds.length} series-only`}
              </span>
            </div>
            <label className="relative mt-4 block">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#78847C]" />
              <input
                value={collectionSearch}
                onChange={(event) => setCollectionSearch(event.target.value)}
                placeholder="Filter collection names"
                aria-label="Filter TCIA collection names"
                className="h-9 w-full border border-[#E6E5DE] bg-[#F7F5EF] pl-9 pr-3 text-xs outline-none focus:border-[#64816C]"
              />
            </label>
          </div>
          <div className="imaging-collection-list">
            {loading ? (
              <p className="px-4 py-10 text-center text-xs text-[#78847C]">Loading collection metadata…</p>
            ) : filteredCollections.length || filteredSeriesOnlyCollectionIds.length ? (
              <>
                {filteredCollections.map((collection) => (
                  <button
                    type="button"
                    key={collection.collection_id}
                    onClick={() => {
                      setError('');
                      setSeries([]);
                      setSeriesLoading(true);
                      setSelectedCollection(collection.collection_id);
                    }}
                    aria-current={selectedCollection === collection.collection_id ? 'true' : undefined}
                    className={`imaging-collection-option ${
                      selectedCollection === collection.collection_id
                        ? 'border-[#244638] bg-[#E6ECE5]/65'
                        : 'border-transparent hover:bg-[#F7F5EF]'
                    }`}
                  >
                    <span className="block text-xs font-medium leading-5 text-[#26332C]">{collection.collection_name}</span>
                    <span className="mt-1 block truncate text-[9px] text-[#78847C]">{collection.collection_id}</span>
                  </button>
                ))}
                {filteredSeriesOnlyCollectionIds.map((collectionId) => (
                  <button
                    type="button"
                    key={collectionId}
                    onClick={() => {
                      setError('');
                      setSeries([]);
                      setSeriesLoading(true);
                      setSelectedCollection(collectionId);
                    }}
                    aria-current={selectedCollection === collectionId ? 'true' : undefined}
                    className={`imaging-collection-option ${
                      selectedCollection === collectionId
                        ? 'border-[#244638] bg-[#E6ECE5]/65'
                        : 'border-transparent hover:bg-[#F7F5EF]'
                    }`}
                  >
                    <span className="block text-xs font-medium leading-5 text-[#26332C]">{collectionId}</span>
                    <span className="mt-1 block text-[9px] text-[#78847C]">Series only · collection metadata not stored</span>
                  </button>
                ))}
              </>
            ) : (
              <p className="px-4 py-10 text-center text-xs text-[#78847C]">
                {error ? 'Collection records are unavailable.' : 'No collection names match the filter.'}
              </p>
            )}
          </div>
          <p className="border-t border-[#E6E5DE] px-4 py-3 text-[10px] leading-5 text-[#78847C]">
            Names come from TCIA collection metadata. Series-only identifiers are shown where indexed series lack a stored collection record.
          </p>
        </aside>

        <div className="imaging-research-detail">
          <section className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(240px,0.6fr)]">
            <div className="scan-viewport imaging-viewer-placeholder">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#D6C4A5]">DICOM viewer</p>
                  <h2 className="mt-2 text-sm font-semibold text-white">Image rendering unavailable</h2>
                </div>
                <ScanLine size={18} className="text-[#D6C4A5]" />
              </div>
              <div className="mx-auto max-w-sm py-8 text-center">
                <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full border border-white/20 text-[#D6C4A5]">
                  <Database size={22} strokeWidth={1.4} />
                </div>
                <p className="text-sm font-medium text-white">No diagnostic image loaded</p>
                <p className="mt-2 text-xs leading-5 text-white/60">
                  A verified DICOMweb integration and image renderer are not configured. This area is reserved for a future authorized viewer.
                </p>
              </div>
              <p className="border-t border-white/15 pt-3 text-[9px] text-white/45">
                Metadata preview only · No clinical interpretation or image display
              </p>
            </div>

            <section className="imaging-collection-dossier">
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Selected collection</p>
              <h2 className="display-heading mt-2 text-2xl leading-tight text-[#244638]">
                {selected?.collection_name || (selectedCollection || (loading ? 'Loading…' : 'Select a collection'))}
              </h2>
              <p className="mt-2 break-all font-mono text-[9px] text-[#78847C]">{selected?.collection_id || selectedCollection}</p>
              {!selected && selectedCollection && (
                <p className="mt-2 text-[10px] leading-5 text-[#78847C]">
                  This identifier is present in indexed series, but no matching collection metadata record is stored.
                </p>
              )}
              <div className="mt-5 border-t border-[#E6E5DE] pt-3">
                <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#78847C]">Modality in returned series</p>
                <p className="mt-1 text-xs text-[#26332C]">{seriesModalities.length ? seriesModalities.join(', ') : 'Not reported'}</p>
              </div>
              <div className="mt-3 border-t border-[#E6E5DE] pt-3">
                <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#78847C]">Access / license</p>
                <p className="mt-1 text-xs leading-5 text-[#78847C]">
                  {selected
                    ? selected.access_type || selected.licensing_notes || 'Not returned by the collection endpoint. Review TCIA terms before use.'
                    : 'No collection access or licensing metadata is stored for this identifier. Review TCIA terms before use.'}
                </p>
              </div>
              {selected?.source_url && (
                <a href={selected.source_url} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-1 text-[10px] font-semibold text-[#244638] hover:underline">
                  Open TCIA source endpoint <ArrowUpRight size={12} />
                </a>
              )}
            </section>
          </section>

          <section className="imaging-series-ledger">
            <div className="flex flex-col gap-2 border-b border-[#E6E5DE] px-4 py-4 sm:flex-row sm:items-end sm:justify-between sm:px-5">
              <div>
                <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#64816C]">Retrieved metadata</p>
                <h2 className="mt-1 text-sm font-semibold text-[#244638]">Series in selected collection</h2>
              </div>
              <p className="text-[10px] text-[#78847C]">
                {seriesLoading ? 'Retrieving series…' : `${series.length} returned · endpoint capped at 30`}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left">
                <thead className="bg-[#F7F5EF] text-[9px] uppercase tracking-[0.12em] text-[#78847C]">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Series UID</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Modality / body region</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Images</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Description / manufacturer</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Provenance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6E5DE]">
                  {seriesLoading ? (
                    <tr><td colSpan={5} className="px-4 py-12 text-center text-xs text-[#78847C]"><LoaderCircle size={15} className="mr-2 inline animate-spin" />Loading series metadata…</td></tr>
                  ) : series.length ? series.map((item) => (
                    <tr key={item.series_uid} className="align-top hover:bg-[#F7F5EF]/60">
                      <td className="max-w-[200px] break-all px-4 py-3 font-mono text-[9px] text-[#26332C]">{item.series_uid}</td>
                      <td className="px-4 py-3 text-xs text-[#26332C]">
                        {item.modality || 'Not reported'}
                        <span className="mt-1 block text-[10px] text-[#78847C]">{item.body_part_examined || 'Body region not reported'}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#26332C]">{item.image_count ?? 'Not reported'}</td>
                      <td className="max-w-[220px] px-4 py-3 text-xs text-[#52675A]">
                        {item.series_description || 'Description not reported'}
                        <span className="mt-1 block text-[10px] text-[#78847C]">{item.manufacturer || 'Manufacturer not reported'}</span>
                      </td>
                      <td className="px-4 py-3">
                        {item.source_url ? (
                          <a href={item.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold text-[#244638] hover:underline">
                            TCIA API <ArrowUpRight size={11} />
                          </a>
                        ) : <span className="text-[10px] text-[#78847C]">No source URL stored</span>}
                      </td>
                    </tr>
                  )) : (
                    <tr><td colSpan={5} className="px-4 py-12 text-center text-xs text-[#78847C]">
                      {error ? 'Series records could not be loaded.' : 'No series metadata is stored for this collection.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </section>

      <p className="flex items-start gap-2 border-t border-[#E6E5DE] pt-4 text-[10px] leading-5 text-[#78847C]">
        <Database size={13} className="mt-0.5 shrink-0" />
        TCIA collection and series metadata are source-attributed; modality, counts, access, and licensing are shown only when provided by the API.
      </p>
    </div>
  );
}
