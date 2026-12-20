import { Inbox } from 'lucide-react';

interface EmptyStateProps {
  title: string;
  description: string;
}

export function EmptyState({ title, description }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sage/50 text-secondary mb-4">
        <Inbox size={28} />
      </div>
      <h3 className="text-[15px] font-semibold text-text-main">{title}</h3>
      <p className="mt-1 text-[13px] text-text-secondary max-w-sm">{description}</p>
    </div>
  );
}
