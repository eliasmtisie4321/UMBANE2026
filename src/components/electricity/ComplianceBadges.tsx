import { Badge } from '@/components/ui'
import type { TariffCompliance } from '@/types/electricity'

/** The database's compliance flags for a tariff, as badges; "Compliant" only when none apply. */
export function ComplianceBadges({ compliance }: { compliance: TariffCompliance | null }) {
  if (!compliance) return <span className="text-on-surface-variant">-</span>
  const flags: Array<{ text: string; tone: 'error' | 'warning' }> = []
  if (compliance.exceedsApproved) flags.push({ text: 'Charged above approved', tone: 'error' })
  if (compliance.isExpired) flags.push({ text: 'Expired', tone: 'error' })
  if (compliance.missingApproval) flags.push({ text: 'Approval missing', tone: 'warning' })
  if (compliance.approvedRatesMissing)
    flags.push({ text: 'Approved rates not recorded', tone: 'warning' })
  if (compliance.expiresWithin30Days)
    flags.push({ text: 'Expires within 30 days', tone: 'warning' })
  if (flags.length === 0) return <Badge tone="success">Compliant</Badge>
  return (
    <span className="flex flex-wrap gap-1">
      {flags.map((f) => (
        <Badge key={f.text} tone={f.tone}>
          {f.text}
        </Badge>
      ))}
    </span>
  )
}
