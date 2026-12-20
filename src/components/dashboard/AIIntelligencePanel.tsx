import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Brain,
  Info,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AIFinding } from '../../types/dashboard';

const severityConfig: Record<
  AIFinding['severity'],
  { icon: ReactNode; bg: string; border: string; text: string; badge: string }
> = {
  info: {
    icon: <Info size={16} />,
    bg: 'bg-blue-50/70',
    border: 'border-blue-200/80',
    text: 'text-[#3B7EA1]',
    badge: 'bg-blue-100 text-[#3B7EA1]',
  },
  warning: {
    icon: <AlertTriangle size={16} />,
    bg: 'bg-amber-50/70',
    border: 'border-amber-200/80',
    text: 'text-[#C4842D]',
    badge: 'bg-amber-100 text-[#C4842D]',
  },
  critical: {
    icon: <AlertCircle size={16} />,
    bg: 'bg-red-50/70',
    border: 'border-red-200/80',
    text: 'text-[#B94A48]',
    badge: 'bg-red-100 text-[#B94A48]',
  },
};

interface AIIntelligencePanelProps {
  data: AIFinding[];
}

export function AIIntelligencePanel({ data }: AIIntelligencePanelProps) {
  const [resolvedIds, setResolvedIds] = useState<string[]>([]);

  const handleResolve = (id: string) => {
    setResolvedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  return (
    <div className="glass-card p-6 border-l-4 border-l-[#D6C4A5] flex flex-col h-full relative overflow-hidden">
      {/* Subtle background glow */}
      <div className="absolute top-0 right-0 w-48 h-48 bg-gradient-to-b from-[#D6C4A5]/15 to-transparent rounded-full blur-2xl pointer-events-none" />

      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#244638] to-[#1a3429] text-[#D6C4A5] shadow-sm">
            <Brain size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[17px] font-bold text-[#26332C]">CLINIQ Intelligence</h3>
              <span className="rounded-full bg-[#D6C4A5]/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#244638] border border-[#D6C4A5]/40">
                Decision Support (Demo)
              </span>
            </div>
            <p className="text-[12px] text-[#78847C] mt-0.5">
              Synthetic demonstration findings — not real patient information or validated clinical results.
            </p>
          </div>
        </div>

        <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-[#3A7D44] bg-green-50 px-2 py-0.5 rounded-full border border-green-200">
          <Sparkles size={12} /> Active Telemetry
        </span>
      </div>

      {/* Findings List */}
      <div className="space-y-3 flex-1 mb-4">
        {data.map((finding) => {
          const config = severityConfig[finding.severity];
          const isResolved = resolvedIds.includes(finding.id);

          return (
            <div
              key={finding.id}
              className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 transition-all ${
                isResolved
                  ? 'bg-[#E6ECE5]/30 border-[#E6E5DE] opacity-60'
                  : `${config.bg} ${config.border} hover:bg-white`
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <span className={`mt-0.5 shrink-0 ${config.text}`}>{config.icon}</span>
                <div className="min-w-0">
                  <p
                    className={`text-[13px] font-semibold text-[#26332C] ${
                      isResolved ? 'line-through text-[#78847C]' : ''
                    }`}
                  >
                    {finding.message}
                  </p>
                  <p className="text-[11px] text-[#78847C] mt-0.5 flex items-center gap-1.5">
                    <UserCheck size={12} className="text-[#64816C]" />
                    Requires authorized human verification before database reconciliation
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${config.badge}`}
                >
                  {finding.count}
                </span>

                <button
                  onClick={() => handleResolve(finding.id)}
                  className={`text-[11px] px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                    isResolved
                      ? 'bg-white text-[#78847C] border border-[#E6E5DE]'
                      : 'bg-[#244638] text-white hover:bg-[#2d5645]'
                  }`}
                >
                  {isResolved ? 'Resolved' : 'Review'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Strict Ethical AI Disclaimer (Mandatory Regulatory Compliance) */}
      <div className="flex items-start gap-2.5 rounded-xl bg-[#F7F5EF] p-3 border border-[#E6E5DE] mb-4">
        <ShieldAlert size={16} className="text-[#C4842D] mt-0.5 shrink-0" />
        <p className="text-[11px] text-[#78847C] leading-relaxed">
          <strong className="text-[#26332C]">Regulatory Decision-Support Boundary:</strong> CLINIQ AI operates strictly as an operational surveillance tool under 21 CFR Part 11. It does not diagnose patients, determine therapeutic dosing, or make autonomous clinical decisions. Synthetic demonstration data — not real patient information or validated clinical results.
        </p>
      </div>

      {/* Footer Action */}
      <div className="pt-3 border-t border-[#E6E5DE] flex items-center justify-between">
        <span className="text-[11px] text-[#78847C]">3 unreviewed operational items</span>
        <button
          onClick={() => alert('Displaying all 19 system data validation findings')}
          className="flex items-center gap-1.5 text-[12px] font-bold text-[#244638] hover:text-[#2d5645] transition-colors"
        >
          <span>View All Findings</span>
          <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}
