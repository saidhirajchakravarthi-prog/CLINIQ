import {
  FlaskConical,
  Users,
  Database,
  Activity,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { KPICard as KPICardType } from '../../types/dashboard';

const iconMap: Record<string, ReactNode> = {
  Users: <Users size={22} />,
  FlaskConical: <FlaskConical size={22} />,
  Database: <Database size={22} />,
  Activity: <Activity size={22} />,
};

interface KPICardProps {
  data: KPICardType;
}

export function KPICard({ data }: KPICardProps) {
  return (
    <div className="glass-card p-5 relative overflow-hidden group">
      {/* Subtle top edge champagne highlight on hover */}
      <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-[#D6C4A5]/0 to-transparent group-hover:via-[#D6C4A5] transition-all duration-500" />

      <div className="flex items-start justify-between">
        <div className="rounded-xl bg-[#E6ECE5] p-3 text-[#244638] shadow-xs group-hover:bg-[#244638] group-hover:text-[#D6C4A5] transition-all duration-300">
          {iconMap[data.icon] || <FlaskConical size={22} />}
        </div>
      </div>

      <div className="mt-4">
        <p className="text-[30px] font-bold text-[#26332C] leading-none tracking-tight font-sans">{data.value}</p>
        <p className="mt-2 text-[13px] font-bold text-[#26332C]">{data.title}</p>
        <p className="mt-0.5 text-[11px] text-[#78847C]">{data.subtitle}</p>
      </div>
    </div>
  );
}
