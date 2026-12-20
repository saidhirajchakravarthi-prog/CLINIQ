import { Clock } from 'lucide-react';
import type { ActivityFeedItem } from '../../types/dashboard';

const roleStyles: Record<
  string,
  { bg: string; text: string; badge: string }
> = {
  'Research Coordinator': {
    bg: 'bg-[#244638]',
    text: 'text-white',
    badge: 'bg-[#E6ECE5] text-[#244638]',
  },
  'Data Manager': {
    bg: 'bg-[#64816C]',
    text: 'text-white',
    badge: 'bg-[#E6ECE5] text-[#26332C]',
  },
  'Principal Investigator': {
    bg: 'bg-[#D6C4A5]',
    text: 'text-[#244638]',
    badge: 'bg-[#D6C4A5]/30 text-[#244638]',
  },
  'Regulatory Officer': {
    bg: 'bg-[#3B7EA1]',
    text: 'text-white',
    badge: 'bg-blue-50 text-[#3B7EA1]',
  },
  'Clinical Monitor': {
    bg: 'bg-[#C4842D]',
    text: 'text-white',
    badge: 'bg-amber-50 text-[#C4842D]',
  },
};

interface RecentActivityProps {
  data: ActivityFeedItem[];
}

export function RecentActivity({ data }: RecentActivityProps) {
  return (
    <div className="glass-card p-6 flex flex-col h-full">
      <div className="flex items-center justify-between mb-5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[16px] font-bold text-[#26332C]">Recent Activity</h3>
            <span className="rounded-full bg-[#E6ECE5] px-2 py-0.5 text-[10px] font-semibold text-[#244638]">
              Audit Trail Logged
            </span>
          </div>
          <p className="text-[12px] text-[#78847C] mt-0.5">
            Demonstration audit log of simulated team actions (Zero PII exposed)
          </p>
        </div>

        <span className="text-[11px] font-mono text-[#78847C] bg-[#F7F5EF] px-2.5 py-1 rounded-lg border border-[#E6E5DE]">
          21 CFR Part 11
        </span>
      </div>

      <div className="flex-1 space-y-3">
        {data.map((item) => {
          const initials = item.actor
            .split(' ')
            .map((n) => n[0])
            .join('');
          const style = roleStyles[item.role] || roleStyles['Data Manager'];

          return (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/75 hover:bg-white border border-[#E6E5DE]/80 hover:border-[#D6C4A5]/60 transition-all duration-200"
            >
              <div className="flex items-center gap-3 min-w-0">
                {/* Initials avatar with role color */}
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-bold text-[11px] shadow-xs ${style.bg} ${style.text}`}
                >
                  {initials}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-bold text-[#26332C] truncate">
                      {item.actor}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.2 rounded-full ${style.badge}`}
                    >
                      {item.role}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#78847C] truncate mt-0.5">
                    {item.action}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-[#78847C] shrink-0 font-medium">
                <Clock size={12} />
                <span>{item.timestamp}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 pt-3 border-t border-[#E6E5DE] flex items-center justify-between text-[11px] text-[#78847C]">
        <span>All transactions digitally signed and immutable</span>
        <button
          onClick={() => alert('Exporting 21 CFR Part 11 Audit Trail log')}
          className="text-[#244638] font-bold hover:underline"
        >
          View Full Audit Trail →
        </button>
      </div>
    </div>
  );
}
