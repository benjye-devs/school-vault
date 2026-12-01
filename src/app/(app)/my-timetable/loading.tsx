import { PageSkeleton } from '@/components/ui';

export default function MyTimetableLoading() {
  return <PageSkeleton cards={4} showFilters={false} />;
}