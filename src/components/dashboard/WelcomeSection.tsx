import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  Download,
  Scan,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import type { DateRange } from '../../types/dashboard';

interface WelcomeSectionProps {
  dateRange: DateRange;
  onDateRangeChange: (range: DateRange) => void;
  onOpenDossier?: () => void;
}

const rangeLabels: Record<DateRange, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  custom: 'Custom range',
};

export function WelcomeSection({
  dateRange,
  onDateRangeChange,
  onOpenDossier,
}: WelcomeSectionProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState(false);

  const [greeting] = useState(() => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  });

  const handleExport = () => {
    setExportNotice(true);
    setTimeout(() => setExportNotice(false), 3500);
  };

  return (
    <div className="relative rounded-2xl bg-gradient-to-r from-white via-white/90 to-[#E6ECE5]/40 border border-[#E6E5DE] p-6 shadow-sm overflow-hidden animate-fade-in">
      {/* Decorative subtle background accents */}
      <div className="absolute top-0 right-0 w-80 h-full bg-gradient-to-l from-[#D6C4A5]/10 via-transparent to-transparent pointer-events-none" />
      <div className="accent-line absolute top-0 left-0 right-0" />

      <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E6ECE5] px-3 py-0.5 text-[11px] font-semibold text-[#244638] border border-[#244638]/20">
              <Sparkles size={12} className="text-[#D6C4A5]" />
              Enterprise Clinical Research Intelligence
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#D6C4A5]/25 px-2.5 py-0.5 text-[11px] font-medium text-[#244638] border border-[#D6C4A5]/40">
              Synthetic Demonstration Dataset
            </span>
          </div>

          <h1 className="text-[24px] md:text-[28px] font-bold text-[#26332C] leading-tight font-sans tracking-tight">
            {greeting}, Research Team
          </h1>
          <p className="mt-1 text-[13px] md:text-[14px] text-[#78847C] max-w-2xl leading-relaxed">
            Monitor clinical research operations, trial performance and data quality across your organization.
          </p>
        </div>

        {/* Action button cluster */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Quick Launcher for MedicalKits Anatomical Scan Dossier */}
          {onOpenDossier && (
            <button
              onClick={onOpenDossier}
              className="flex items-center gap-2 rounded-xl bg-[#244638] px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-[#2d5645] transition-all shadow-md hover:shadow-lg ring-1 ring-white/20"
            >
              <Scan size={16} className="text-[#D6C4A5]" />
              <span>Inspect Clinical Record & Scans</span>
            </button>
          )}

          {/* Date range selector */}
          <div className="relative">
            <button
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="flex items-center gap-2 rounded-xl border border-[#E6E5DE] bg-white px-3.5 py-2 text-[13px] font-medium text-[#26332C] hover:border-[#D6C4A5] transition-all shadow-xs"
              aria-label="Select date range"
              aria-expanded={dropdownOpen}
            >
              <Calendar size={15} className="text-[#64816C]" />
              <span>{rangeLabels[dateRange]}</span>
              <ChevronDown
                size={14}
                className={`text-[#78847C] transition-transform duration-200 ${
                  dropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {dropdownOpen && (
              <div className="absolute right-0 z-30 mt-2 w-48 rounded-xl border border-[#E6E5DE] bg-white shadow-xl py-1.5 animate-fade-in">
                {(Object.keys(rangeLabels) as DateRange[]).map((key) => (
                  <button
                    key={key}
                    onClick={() => {
                      onDateRangeChange(key);
                      setDropdownOpen(false);
                    }}
                    className={`w-full text-left px-4 py-2 text-[13px] transition-colors flex items-center justify-between ${
                      dateRange === key
                        ? 'bg-[#E6ECE5] text-[#244638] font-bold'
                        : 'text-[#26332C] hover:bg-[#F7F5EF]'
                    }`}
                  >
                    <span>{rangeLabels[key]}</span>
                    {dateRange === key && <span className="h-1.5 w-1.5 rounded-full bg-[#244638]" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Export Report Action */}
          <button
            onClick={handleExport}
            className="flex items-center gap-2 rounded-xl border border-[#E6E5DE] bg-white px-3.5 py-2 text-[13px] font-medium text-[#244638] hover:bg-[#E6ECE5] transition-all shadow-xs"
          >
            <Download size={15} className="text-[#244638]" />
            <span className="hidden sm:inline">Export Report</span>
          </button>
        </div>
      </div>

      {/* Export notification toast banner */}
      {exportNotice && (
        <div className="mt-4 flex items-center justify-between rounded-xl bg-[#244638] p-3 text-white text-[12px] shadow-lg animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-[#D6C4A5]" />
            <span>
              Executive Report (PDF & CSV) generated: <strong>CLINIQ_Executive_Overview_2026.pdf</strong>
            </span>
          </div>
          <span className="text-[11px] font-mono text-[#D6C4A5]">2.4 MB · Ready</span>
        </div>
      )}
    </div>
  );
}
