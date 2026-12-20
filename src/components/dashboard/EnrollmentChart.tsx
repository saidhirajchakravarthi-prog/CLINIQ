import { ArrowUpRight } from 'lucide-react';
import type { EnrollmentData } from '../../types/dashboard';

interface EnrollmentChartProps {
  data: EnrollmentData[];
}

export function EnrollmentChart({ data }: EnrollmentChartProps) {
  return (
    <div className="glass-card p-6 flex flex-col h-full">
      <div className="flex items-center justify-between mb-5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[16px] font-bold text-[#26332C]">Trial Enrollment Progress</h3>
            <span className="rounded-full bg-[#E6ECE5] px-2 py-0.5 text-[10px] font-semibold text-[#244638]">
              Target vs Actual (Participants)
            </span>
          </div>
          <p className="text-[12px] text-[#78847C] mt-0.5">
            Synthetic demonstration data — not real patient information or validated clinical results.
          </p>
        </div>
        <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#78847C]">
          <span className="h-2 w-2 rounded-full bg-[#244638]" /> ≥80%
          <span className="h-2 w-2 rounded-full bg-[#64816C] ml-2" /> 60-79%
          <span className="h-2 w-2 rounded-full bg-[#D6C4A5] ml-2" /> &lt;60%
        </div>
      </div>

      <div className="flex-1 space-y-4">
        {data.map((trial) => {
          const barColor =
            trial.percent >= 80
              ? 'bg-[#244638]'
              : trial.percent >= 60
                ? 'bg-[#64816C]'
                : 'bg-[#D6C4A5]';

          return (
            <div
              key={trial.trialId}
              className="group p-3 rounded-xl bg-white/70 hover:bg-white border border-[#E6E5DE]/80 hover:border-[#D6C4A5]/60 transition-all duration-200"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[12px] font-mono font-bold text-[#244638] bg-[#E6ECE5] px-2 py-0.5 rounded-lg border border-[#244638]/10">
                    {trial.trialId}
                  </span>
                  <span className="text-[13px] font-semibold text-[#26332C] truncate">
                    {trial.therapeuticArea}
                  </span>
                </div>

                <div className="flex items-center gap-3 shrink-0 ml-2">
                  <span className="text-[11px] font-medium text-[#78847C]">
                    <strong className="text-[#26332C]">{trial.enrolled}</strong> / {trial.target} participants
                  </span>
                  <span className="text-[13px] font-bold text-[#244638] w-12 text-right">
                    {trial.percent}%
                  </span>
                </div>
              </div>

              {/* Progress track */}
              <div className="h-2.5 w-full rounded-full bg-[#E6ECE5] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-1000 ease-out ${barColor}`}
                  style={{ width: `${trial.percent}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-5 pt-3 border-t border-[#E6E5DE] flex items-center justify-between text-[11px] text-[#78847C]">
        <span>Aggregated across 5 illustrative study cohorts</span>
        <span className="text-[#244638] font-semibold flex items-center gap-1 cursor-pointer hover:underline">
          View study recruitment table <ArrowUpRight size={12} />
        </span>
      </div>
    </div>
  );
}
