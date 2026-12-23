import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { OrgProvider } from '@/lib/org';

export default async function OrgLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgId: string }>;
}) {
  const { orgId } = await params;
  return (
    <OrgProvider orgId={orgId}>
      <Shell>{children}</Shell>
    </OrgProvider>
  );
}
