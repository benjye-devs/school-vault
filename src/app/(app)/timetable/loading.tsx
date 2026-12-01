import { PageSkeleton } from '@/components/ui';

export default function TimetableLoading() {
  return <PageSkeleton cards={3} showFilters={false} />;
}
