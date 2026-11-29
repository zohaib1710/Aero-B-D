import { PageHeader, Status, Money, Empty } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
export default function Showcase() {
  return (
    <>
      <PageHeader
        title="Component showcase"
        description="Development-only visual reference for Aero Group components."
      />
      <div className="panel space-y-6">
        <div className="flex gap-3 flex-wrap">
          <Button>Primary action</Button>
          <Button variant="outline">Secondary</Button>
          <Button variant="destructive">Destructive</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex gap-3 flex-wrap">
          {['complete', 'pending', 'overdue', 'simulated', 'failed', 'uncertain'].map((v) => (
            <Status key={v} value={v} />
          ))}
        </div>
        <Money value="1234567.89" />
        <Input placeholder="Input example" aria-label="Input example" />
        <Empty />
      </div>
    </>
  );
}
