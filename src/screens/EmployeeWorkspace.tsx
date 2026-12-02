import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardList, Clock } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/useAuth'
import { Panel, ResourceBoundary } from '@/components/dashboard/Panel'
import { PageHeader } from '@/components/data/PageHeader'
import { TicketPriorityBadge } from '@/components/support/TicketBadges'
import { TaskStatusBadge } from '@/components/team/TeamBadges'
import { useResource } from '@/hooks/useResource'
import { listTasks } from '@/services/tasks'
import { formatDate, formatNumber } from '@/utils/format'
import type { TaskListItem } from '@/types/team'

const todayLocal = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'normal',
}: {
  label: string
  value: number
  detail: string
  icon: typeof ClipboardList
  tone?: 'normal' | 'danger'
}) {
  return (
    <div className="rounded-xl border border-outline-variant bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-label-md font-medium text-on-surface-variant">{label}</span>
        <Icon size={19} aria-hidden="true" className={tone === 'danger' ? 'text-error' : 'text-primary'} />
      </div>
      <p className={`mt-2 text-headline-lg font-bold ${tone === 'danger' ? 'text-error' : 'text-on-surface'}`}>
        {formatNumber(value)}
      </p>
      <p className="text-label-md text-on-surface-variant">{detail}</p>
    </div>
  )
}

function TaskCard({ task }: { task: TaskListItem }) {
  return (
    <Link
      to={`/tasks/${task.id}`}
      className="block rounded-xl border border-outline-variant bg-surface p-4 transition-colors hover:bg-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-on-surface">{task.title}</p>
          <p className="mt-1 font-mono text-label-md text-on-surface-variant">{task.reference}</p>
        </div>
        <TaskStatusBadge status={task.displayStatus} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-label-md text-on-surface-variant">
        <TicketPriorityBadge priority={task.priority} />
        {task.propertyName && <span>{task.propertyName}</span>}
        {task.customerName && <span>{task.customerName}</span>}
        {task.dueDate && (
          <span className={task.isOverdue ? 'font-semibold text-error' : ''}>
            Due {formatDate(task.dueDate)}{task.isOverdue ? ' · Overdue' : ''}
          </span>
        )}
      </div>
    </Link>
  )
}

/** A staff-only landing page built from the existing assigned-task view and RLS rules. */
export default function EmployeeWorkspace() {
  const { profile } = useAuth()
  const state = useResource(
    () =>
      listTasks(
        { search: '', sort: 'due_date', ascending: true, page: 1, pageSize: 100 },
        { status: 'active', category: '', priority: '', assignee: profile?.id ?? '' },
      ),
    `employee-work-${profile?.id ?? 'none'}`,
  )

  const tasks = state.data?.rows ?? []
  const today = todayLocal()
  const pending = tasks.filter((task) => task.status === 'todo').length
  const inProgress = tasks.filter((task) => task.status === 'in_progress').length
  const overdue = tasks.filter((task) => task.isOverdue).length
  const dueToday = tasks.filter((task) => task.dueDate === today).length
  const firstName = profile?.full_name.trim().split(/\s+/)[0]

  return (
    <>
      <PageHeader
        title={firstName ? `My Work, ${firstName}` : 'My Work'}
        subtitle="Your assignments, deadlines and the next actions to complete."
        actions={
          <Link to="/tasks" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-outline px-3 py-2 text-sm font-medium text-on-surface hover:bg-surface-container">
            <ClipboardList size={16} aria-hidden="true" /> All my tasks
          </Link>
        }
      />
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Pending" value={pending} detail="Waiting to start" icon={Clock} />
        <Metric label="In progress" value={inProgress} detail="Currently being worked on" icon={ClipboardList} />
        <Metric label="Due today" value={dueToday} detail="Assignments due today" icon={CalendarClock} />
        <Metric label="Overdue" value={overdue} detail="Need your attention" icon={AlertTriangle} tone={overdue > 0 ? 'danger' : 'normal'} />
      </div>
      <Panel title="Your active assignments" subtitle="Open a task to read the instructions, post an update or upload proof of work.">
        <ResourceBoundary
          state={state}
          isEmpty={(result) => result.rows.length === 0}
          empty={
            <div className="py-5 text-center">
              <CheckCircle2 size={30} className="mx-auto mb-2 text-primary" aria-hidden="true" />
              <p className="font-semibold text-on-surface">You're all caught up.</p>
              <p className="mt-1 text-sm text-on-surface-variant">New assignments will appear here when a manager assigns work to you.</p>
            </div>
          }
        >
          {(result) => (
            <div className="flex flex-col gap-3">
              {result.rows.slice(0, 8).map((task) => <TaskCard key={task.id} task={task} />)}
              {result.rows.length > 8 && (
                <Link to="/tasks" className="self-start text-sm font-semibold text-primary hover:underline">
                  View all {formatNumber(result.total)} tasks
                </Link>
              )}
            </div>
          )}
        </ResourceBoundary>
      </Panel>
    </>
  )
}
