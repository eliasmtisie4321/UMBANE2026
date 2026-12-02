import { Copy, Mail, MessageCircle, MessagesSquare, Share2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui'
import { secondaryLink } from '@/components/data/linkStyles'

interface TaskShareActionsProps {
  taskId: string
  title: string
  reference: string
}

/** Shares only an authenticated task URL; recipients must sign in and pass the task's normal RLS checks. */
export function TaskShareActions({ taskId, title, reference }: TaskShareActionsProps) {
  const [notice, setNotice] = useState<string | null>(null)
  const url = typeof window === 'undefined' ? '' : `${window.location.origin}/tasks/${encodeURIComponent(taskId)}`
  const message = `Umbane task: ${title} (${reference})\nOpen securely in Umbane: ${url}`
  const encoded = encodeURIComponent(message)
  const email = `mailto:?subject=${encodeURIComponent(`Umbane task: ${reference}`)}&body=${encoded}`
  const whatsapp = `https://wa.me/?text=${encoded}`

  async function copyLink() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(url)
      setNotice('Secure task link copied. Paste it into an Umbane message or another channel.')
    } catch {
      setNotice('Copy is unavailable in this browser. Use WhatsApp or email instead.')
    }
  }

  async function shareFromDevice() {
    if (navigator.share) {
      try {
        await navigator.share({ title: `Umbane task: ${reference}`, text: message, url })
        setNotice('Share sheet opened.')
        return
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return
      }
    }
    await copyLink()
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Share task">
      <Button variant="secondary" onClick={() => void shareFromDevice()}>
        <Share2 size={16} aria-hidden="true" /> Share
      </Button>
      <a className={secondaryLink} href="#task-updates">
        <MessagesSquare size={16} aria-hidden="true" /> In Umbane
      </a>
      <a className={secondaryLink} href={whatsapp} target="_blank" rel="noreferrer">
        <MessageCircle size={16} aria-hidden="true" /> WhatsApp
      </a>
      <a className={secondaryLink} href={email}>
        <Mail size={16} aria-hidden="true" /> Email
      </a>
      <Button variant="secondary" onClick={() => void copyLink()}>
        <Copy size={16} aria-hidden="true" /> Copy link
      </Button>
      {notice && <span role="status" className="text-label-md text-on-surface-variant">{notice}</span>}
    </div>
  )
}
