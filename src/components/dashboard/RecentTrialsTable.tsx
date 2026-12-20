import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ClinicalTrial } from '../../types/dashboard';

interface RecentTrialsTableProps {
  data: ClinicalTrial[];
  onInspectTrial?: (trialId: string) => void;
}

type SortKey = 'trialId' | 'studyName' | 'enrollmentPercent' | 'status' | 'researchSites';
type SortDir = 'asc' | 'desc';

const statusStyles: Record<
  ClinicalTrial['status'],
  { badge: string; dot: string }
> = {
  Recruiting: {
    badge: 'bg-green-50 text-[#3A7D44] border-green-200/80',
    dot: 'bg-[#3A7D44]',
  },
  Active: {
    badge: 'bg-[#E6ECE5] text-[#244638] border-[#244638]/20',
    dot: 'bg-[#244638]',
  },
  'Under Review': {
    badge: 'bg-amber-50 text-[#C4842D] border-amber-200/80',
    dot: 'bg-[#C4842D]',
  },
  Completed: {
    badge: 'bg-[#F7F5EF] text-[#78847C] border-[#E6E5DE]',
    dot: 'bg-[#78847C]',
  },
  'On Hold': {
    badge: 'bg-red-50 text-[#B94A48] border-red-200/80',
    dot: 'bg-[#B94A48]',
  },
};

const PAGE_SIZE = 4;

export function RecentTrialsTable({ data, onInspectTrial }: RecentTrialsTableProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [sortKey, setSortKey] = useState<SortKey>('trialId');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [page, setPage] = useState(0);

  const statuses = ['All', 'Recruiting', 'Active', 'Under Review'];

  const filtered = useMemo(() => {
    let result = data;
    if (statusFilter !== 'All') {
      result = result.filter((t) => t.status === statusFilter);
    }
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (t) =>
          t.trialId.toLowerCase().includes(q) ||
          t.studyName.toLowerCase().includes(q) ||
          t.therapeuticArea.toLowerCase().includes(q) ||
          t.principalInvestigator.toLowerCase().includes(q),
      );
    }
    return result;
  }, [data, statusFilter, search]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const valA = a[sortKey];
      const valB = b[sortKey];
      if (typeof valA === 'number' && typeof valB === 'number') {
        return sortDir === 'asc' ? valA - valB : valB - valA;
      }
      return sortDir === 'asc'
        ? String(valA).localeCompare(String(valB))
        : String(valB).localeCompare(String(valA));
    });
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const paged = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(0);
  }

  return (
    <div className="glass-card p-6">
      {/* Header & Controls */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[17px] font-bold text-[#26332C]">Recent Clinical Trials</h3>
            <span className="rounded-full bg-[#E6ECE5] px-2.5 py-0.5 text-[11px] font-semibold text-[#244638]">
              {sorted.length} active records
            </span>
          </div>
          <p className="text-[12px] text-[#78847C] mt-0.5">
            Synthetic demonstration records — not actual registered clinical trials or live organizational data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search bar */}
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#78847C]"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search studies, PIs..."
              className="w-44 sm:w-56 rounded-xl border border-[#E6E5DE] bg-white/90 pl-8.5 pr-3 py-1.5 text-[12px] text-[#26332C] placeholder:text-[#78847C]/70 shadow-xs focus:outline-none focus:ring-1 focus:ring-[#244638]"
              aria-label="Filter clinical trials"
            />
          </div>

          {/* Status filter pills */}
          <div className="flex items-center gap-1 bg-[#E6ECE5]/60 p-1 rounded-xl border border-[#E6E5DE]">
            {statuses.map((status) => (
              <button
                key={status}
                onClick={() => {
                  setStatusFilter(status);
                  setPage(0);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                  statusFilter === status
                    ? 'bg-[#244638] text-white shadow-xs'
                    : 'text-[#78847C] hover:text-[#26332C]'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Glass Table */}
      <div className="overflow-x-auto rounded-xl border border-[#E6E5DE] bg-white/70 shadow-inner">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-[#E6E5DE] bg-[#E6ECE5]/30">
              <th
                className="py-3 px-4 font-bold text-[#26332C] cursor-pointer hover:text-[#244638]"
                onClick={() => toggleSort('trialId')}
              >
                <span className="flex items-center gap-1">
                  Trial ID <ArrowUpDown size={12} className="opacity-40" />
                </span>
              </th>

              <th
                className="py-3 px-4 font-bold text-[#26332C] cursor-pointer hover:text-[#244638]"
                onClick={() => toggleSort('studyName')}
              >
                <span className="flex items-center gap-1">
                  Study Name <ArrowUpDown size={12} className="opacity-40" />
                </span>
              </th>

              <th className="py-3 px-4 font-bold text-[#78847C] hidden md:table-cell">
                Therapeutic Area
              </th>

              <th className="py-3 px-4 font-bold text-[#78847C] hidden lg:table-cell">
                Principal Investigator
              </th>

              <th
                className="py-3 px-4 font-bold text-[#78847C] hidden sm:table-cell text-center cursor-pointer hover:text-[#244638]"
                onClick={() => toggleSort('researchSites')}
              >
                <span className="flex items-center justify-center gap-1">
                  Sites <ArrowUpDown size={12} className="opacity-40" />
                </span>
              </th>

              <th
                className="py-3 px-4 font-bold text-[#26332C] cursor-pointer hover:text-[#244638]"
                onClick={() => toggleSort('enrollmentPercent')}
              >
                <span className="flex items-center gap-1">
                  Enrollment <ArrowUpDown size={12} className="opacity-40" />
                </span>
              </th>

              <th
                className="py-3 px-4 font-bold text-[#26332C] cursor-pointer hover:text-[#244638]"
                onClick={() => toggleSort('status')}
              >
                <span className="flex items-center gap-1">
                  Status <ArrowUpDown size={12} className="opacity-40" />
                </span>
              </th>

              <th className="py-3 px-4 font-bold text-[#26332C] text-right">
                Actions
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#E6E5DE]/60">
            {paged.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-[13px] text-[#78847C]">
                  No matching clinical studies found.
                </td>
              </tr>
            ) : (
              paged.map((trial) => {
                const style = statusStyles[trial.status] || statusStyles.Active;
                return (
                  <tr
                    key={trial.id}
                    className="hover:bg-[#E6ECE5]/30 transition-colors duration-150 group"
                  >
                    {/* Trial ID */}
                    <td className="py-3.5 px-4 font-mono font-bold text-[#244638] whitespace-nowrap">
                      <span className="rounded-md bg-[#E6ECE5] px-2 py-0.5 border border-[#244638]/10 whitespace-nowrap inline-block">
                        {trial.trialId}
                      </span>
                    </td>

                    {/* Study Name */}
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-[#26332C]">{trial.studyName}</div>
                      <div className="text-[11px] text-[#78847C] md:hidden mt-0.5">
                        {trial.therapeuticArea} · {trial.principalInvestigator}
                      </div>
                    </td>

                    {/* Therapeutic Area */}
                    <td className="py-3.5 px-4 text-[#26332C] hidden md:table-cell font-medium">
                      {trial.therapeuticArea}
                    </td>

                    {/* PI */}
                    <td className="py-3.5 px-4 text-[#78847C] hidden lg:table-cell">
                      {trial.principalInvestigator}
                    </td>

                    {/* Sites */}
                    <td className="py-3.5 px-4 text-center hidden sm:table-cell font-medium text-[#26332C]">
                      {trial.researchSites}
                    </td>

                    {/* Enrollment progress */}
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="h-2 w-16 sm:w-20 rounded-full bg-[#E6ECE5] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-700"
                            style={{
                              width: `${trial.enrollmentPercent}%`,
                              backgroundColor:
                                trial.enrollmentPercent >= 80
                                  ? '#244638'
                                  : trial.enrollmentPercent >= 60
                                    ? '#64816C'
                                    : '#D6C4A5',
                            }}
                          />
                        </div>
                        <span className="font-bold text-[#26332C] text-[12px] w-9">
                          {trial.enrollmentPercent}%
                        </span>
                      </div>
                    </td>

                    {/* Status badge */}
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${style.badge}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                        {trial.status}
                      </span>
                    </td>

                    {/* Action buttons */}
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => onInspectTrial?.(trial.trialId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#244638] text-white hover:bg-[#2d5645] transition-all text-[11px] font-semibold shadow-xs"
                          title="Open Demonstration Clinical Record & Scan Viewport"
                        >
                          <Eye size={13} />
                          <span>Inspect Demo</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination & Footer */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-4 pt-3 border-t border-[#E6E5DE] text-[12px] text-[#78847C]">
        <div className="flex items-center gap-2">
          <span>
            Showing <strong className="text-[#26332C]">{paged.length}</strong> of{' '}
            <strong className="text-[#26332C]">{sorted.length}</strong> records
          </span>
          <span className="text-[#D6C4A5]">·</span>
          <span>Validated eCRF Database</span>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            <button
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
              className="p-1.5 rounded-lg border border-[#E6E5DE] bg-white text-[#26332C] hover:bg-[#E6ECE5] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              aria-label="Previous page"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="px-2 font-medium text-[#26332C]">
              Page {page + 1} of {Math.max(totalPages, 1)}
            </span>
            <button
              disabled={page >= totalPages - 1}
              onClick={() => setPage(page + 1)}
              className="p-1.5 rounded-lg border border-[#E6E5DE] bg-white text-[#26332C] hover:bg-[#E6ECE5] disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              aria-label="Next page"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <button
            onClick={() => alert('Navigating to full Clinical Trials Registry view')}
            className="font-bold text-[#244638] hover:text-[#2d5645] transition-colors hover:underline"
          >
            View all 24 studies →
          </button>
        </div>
      </div>
    </div>
  );
}
