import { FileText } from 'lucide-react'
import { useState } from 'react'
import { openElectricityDocument } from '@/services/electricity'

/** Opens a private authorisation or approval document through a short-lived link. */
export function DocumentLink({ path }: { path: string }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      <button
        type="button"
        className="ml-2 inline-flex items-center gap-1 text-label-md font-medium text-secondary hover:underline"
        onClick={async () => {
          const r = await openElectricityDocument(path)
          if (r.ok) window.open(r.data, '_blank', 'noopener,noreferrer')
          else setError(r.error.message)
        }}
      >
        <FileText size={14} aria-hidden="true" /> Document
      </button>
      {error && <span className="block text-label-md text-error">{error}</span>}
    </>
  )
}
