import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderAt, signedInAs } from '@/auth/authTestUtils'
import * as tasks from '@/services/tasks'
import { ok } from '@/utils/result'
import EmployeeWorkspace from './EmployeeWorkspace'

vi.mock('@/services/tasks', () => ({ listTasks: vi.fn() }))

const list = vi.mocked(tasks.listTasks)

const task = {
  id: 'task-1',
  reference: 'TSK-00041',
  title: 'Inspect prepaid meter',
  category: 'field_maintenance' as const,
  status: 'todo' as const,
  displayStatus: 'todo' as const,
  priority: 'high' as const,
  startDate: null,
  dueDate: '2026-12-10',
  isOverdue: false,
  assignedTo: 'u1',
  assigneeName: 'Test User',
  customerId: 'customer-1',
  customerName: 'Sample Customer',
  propertyId: 'property-1',
  propertyName: 'Unit 12',
  ticketId: null,
  ticketReference: null,
  completedAt: null,
  lastActivityAt: '2026-12-02T08:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  list.mockResolvedValue(ok({ total: 1, rows: [task] }))
})

describe('employee workspace', () => {
  it('loads only active work assigned to the signed-in employee', async () => {
    renderAt(<EmployeeWorkspace />, signedInAs('staff'))
    expect(await screen.findByText('Inspect prepaid meter')).toBeInTheDocument()
    expect(list).toHaveBeenCalledWith(
      { search: '', sort: 'due_date', ascending: true, page: 1, pageSize: 100 },
      { status: 'active', category: '', priority: '', assignee: 'u1' },
    )
  })

  it('shows the employee a useful empty state', async () => {
    list.mockResolvedValue(ok({ total: 0, rows: [] }))
    renderAt(<EmployeeWorkspace />, signedInAs('staff'))
    expect(await screen.findByText("You're all caught up.")).toBeInTheDocument()
  })

  it('links each assignment to its existing task detail page', async () => {
    renderAt(<EmployeeWorkspace />, signedInAs('staff'))
    const link = await screen.findByRole('link', { name: /Inspect prepaid meter/ })
    expect(link).toHaveAttribute('href', '/tasks/task-1')
  })
})
