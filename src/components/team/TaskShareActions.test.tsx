import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TaskShareActions } from './TaskShareActions'

describe('task sharing', () => {
  it('offers secure task links through WhatsApp, email and the device share sheet', () => {
    render(<TaskShareActions taskId="task-123" title="Inspect meter" reference="TSK-0012" />)
    const taskUrl = `${window.location.origin}/tasks/task-123`
    const internal = screen.getByRole('link', { name: 'In Umbane' })
    expect(internal).toHaveAttribute('href', '#task-updates')
    const whatsapp = screen.getByRole('link', { name: 'WhatsApp' })
    const email = screen.getByRole('link', { name: 'Email' })

    expect(whatsapp).toHaveAttribute(
      'href',
      `https://wa.me/?text=${encodeURIComponent(`Umbane task: Inspect meter (TSK-0012)\nOpen securely in Umbane: ${taskUrl}`)}`,
    )
    expect(whatsapp).toHaveAttribute('target', '_blank')
    expect(email.getAttribute('href')).toContain('mailto:?subject=')
    expect(email.getAttribute('href')).toContain(encodeURIComponent(taskUrl))
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument()
  })
})
