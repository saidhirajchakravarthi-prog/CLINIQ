import {
  Calendar,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  MapPin,
  Search as SearchCheck,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Milestone } from '../../types/dashboard';

const typeIcons: Record<Milestone['type'], ReactNode> = {
  'site-initiation': <MapPin size={16} />,
  recruitment: <SearchCheck size={16} />,
  protocol: <ClipboardList size={16} />,
  'data-quality': <CalendarClock size={16} />,
};

const typeLabels: Record<Milestone['type'], string> = {
  'site-initiation': 'Site Initiation Visit',
  recruitment: 'Recruitment Milestone',
  protocol: 'Protocol Review Deadline',
  'data-quality': 'Data Quality Audit',
};

interface UpcomingMilestonesProps {
  data: Milestone[];
}

export function UpcomingMilestones({ data }: UpcomingMilestonesProps) {
  return (
    <div className="glass-card p-6 flex flex-col h-full">
      <div className="flex items-center justify-between mb-5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[16px] font-bold text-[#26332C]">Upcoming Milestones</h3>
            <span className="rounded-full bg-[#E6ECE5] px-2 py-0.5 text-[10px] font-semibold text-[#244638]">
              GCP Critical
            </span>
          </div>
          <p className="text-[12px] text-[#78847C] mt-0.5">
            Synthetic operational milestones — illustrative study schedule.
          </p>
        </div>

        <button
          onClick={() => alert('Opening Clinical Master Calendar modal')}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6E5DE] bg-white/80 text-[12px] font-semibold text-[#244638] hover:bg-[#E6ECE5] transition-all shadow-xs"
        >
          <Calendar size={14} className="text-[#64816C]" />
          <span>View Calendar</span>
        </button>
      </div>

      <div className="flex-1 space-y-3.5">
        {data.map((ms) => (
          <div
            key={ms.id}
            className="flex items-start gap-3.5 p-3 rounded-xl bg-white/75 hover:bg-white border border-[#E6E5DE]/80 hover:border-[#D6C4A5]/60 transition-all duration-200"
          >
            {/* Timeline icon */}
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E6ECE5] text-[#244638]">
              {typeIcons[ms.type] || <Calendar size={16} />}
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] font-bold text-[#26332C] truncate">{ms.title}</p>
                <span className="text-[11px] font-semibold text-[#244638] bg-[#E6ECE5] px-2 py-0.5 rounded-md shrink-0">
                  {new Date(ms.date).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })}
                </span>
              </div>

              <div className="flex items-center gap-2 mt-1">
                <span className="font-mono text-[11px] font-bold text-[#244638] bg-[#D6C4A5]/25 px-1.5 py-0.2 rounded border border-[#D6C4A5]/30">
                  {ms.trialId}
                </span>
                <span className="text-[11px] text-[#78847C]">{typeLabels[ms.type]}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-4 pt-3 border-t border-[#E6E5DE] flex items-center justify-between text-[11px] text-[#78847C]">
        <span>4 deliverables scheduled next 14 calendar days</span>
        <span className="text-[#3A7D44] font-semibold flex items-center gap-1">
          <CheckCircle2 size={12} /> On Schedule
        </span>
      </div>
    </div>
  );
}
