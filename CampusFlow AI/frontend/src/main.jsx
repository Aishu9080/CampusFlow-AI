import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import axios from 'axios'
import {
  Activity, ArrowUpRight, Bell, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, FileText, Inbox,
  LayoutDashboard, ListChecks, LoaderCircle, LogOut, Menu, Plus, Send, Settings,
  ShieldCheck, Sparkles, Target, Upload, X
} from 'lucide-react'
import './style.css'

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://localhost:8000' })
api.interceptors.request.use((config) => {
  const savedToken = localStorage.getItem('autopilot-token')
  if (savedToken) config.headers.Authorization = `Bearer ${savedToken}`
  return config
})
const navigation = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['assistant', 'AI Task Assistant', Sparkles],
  ['email', 'Email Automation', Inbox],
  ['tasks', 'Assignment Manager', ListChecks],
  ['events', 'Events & Deadlines', CalendarDays],
  ['files', 'File Organizer', FileText],
  ['history', 'Automation History', Activity],
  ['analytics', 'Analytics', Target],
  ['settings', 'Settings', Settings],
]

function App() {
  const [token, setToken] = useState(localStorage.getItem('autopilot-token'))
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('autopilot-user') || 'null') } catch { return null }
  })
  const [page, setPage] = useState('dashboard')
  const [collapsed, setCollapsed] = useState(false)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [dashboard, setDashboard] = useState(null)
  const [tasks, setTasks] = useState([])
  const [events, setEvents] = useState([])
  const [automations, setAutomations] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function loadWorkspace() {
    if (!token) return
    setBusy(true)
    setError('')
    try {
      const results = await Promise.all([
        api.get('/api/dashboard'), api.get('/api/tasks'),
        api.get('/api/events'), api.get('/api/automations'),
      ])
      setDashboard(results[0].data)
      setTasks(results[1].data)
      setEvents(results[2].data)
      setAutomations(results[3].data)
    } catch (e) {
      if (e.response?.status === 401) signOut()
      else setError(e.response?.data?.error || 'Could not load your workspace. Check the API and database connection.')
    } finally { setBusy(false) }
  }

  useEffect(() => { loadWorkspace() }, [token])

  function signIn(result) {
    localStorage.setItem('autopilot-token', result.token)
    localStorage.setItem('autopilot-user', JSON.stringify(result.user))
    setToken(result.token)
    setUser(result.user)
  }

  function signOut() {
    localStorage.removeItem('autopilot-token')
    localStorage.removeItem('autopilot-user')
    setToken(null)
    setUser(null)
    setDashboard(null)
  }

  if (!token) return <AuthPage onSuccess={signIn} />

  const selected = navigation.find(([key]) => key === page)
  return <div className={`app-shell ${collapsed ? 'is-collapsed' : ''}`}>
    <aside className={`sidebar ${mobileMenu ? 'mobile-open' : ''}`}>
      <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setPage('dashboard') }}>
        <span className="brand-mark"><Sparkles size={19} /></span>
        <span className="brand-copy"><b>autopilot</b><small>YOUR CAMPUS, IN SYNC</small></span>
      </a>
      <button className="workspace-switch" onClick={() => setPage('settings')} title="Open account settings"><span className="workspace-avatar">{(user?.name || 'S').slice(0, 1).toUpperCase()}</span><span className="workspace-name">{user?.name || 'Student'}<small>Personal workspace</small></span><ChevronDown size={15} /></button>
      <div className="nav-caption">WORKSPACE</div>
      <nav className="main-nav">{navigation.map(([key, label, Icon]) =>
        <button key={key} className={page === key ? 'nav-item selected' : 'nav-item'} title={collapsed ? label : undefined}
          onClick={() => { setPage(key); setMobileMenu(false) }}><Icon size={18} /><span>{label}</span>{key === 'tasks' && dashboard?.pendingTasks > 0 && <em>{dashboard.pendingTasks}</em>}</button>)}
      </nav>
      <div className="sidebar-bottom">
        <button className="nav-item" onClick={() => setPage('settings')}><CircleHelp size={18} /><span>Help & support</span></button>
        <div className="profile"><div className="profile-avatar">{(user?.name || 'S').slice(0, 1).toUpperCase()}</div><div className="profile-details"><b>{user?.name || 'Student'}</b><small>{user?.email}</small></div><button className="icon-button signout" title="Sign out" onClick={signOut}><LogOut size={17} /></button></div>
      </div>
      <button className="collapse-button" aria-label="Toggle sidebar" onClick={() => setCollapsed(!collapsed)}><ChevronLeft size={17} /></button>
    </aside>
    <main className="main-area">
      <header className="topbar">
        <button className="mobile-menu icon-button" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Open menu"><Menu size={19} /></button>
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><b>{selected?.[1]}</b></div>
        <div className="topbar-right"><span className="today-label">{new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span><button className="icon-button notification" title="Notifications" onClick={() => setPage('history')}><Bell size={18} /><i /></button><div className="top-avatar">{(user?.name || 'S').slice(0, 1).toUpperCase()}</div></div>
      </header>
      <div className="page-content">
        {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={loadWorkspace} className="text-button">Retry</button></div>}
        {busy && !dashboard ? <div className="page-loading"><LoaderCircle className="spin" size={22} />Connecting to your workspace…</div> :
          <PageContent page={page} user={user} dashboard={dashboard} tasks={tasks} events={events} automations={automations}
            refresh={loadWorkspace} setPage={setPage} />}
      </div>
      <footer className="footer"><span>© {new Date().getFullYear()} Autopilot</span><span><i className={dashboard ? 'status-dot online' : 'status-dot'} /> {dashboard ? 'All systems operational' : 'Waiting for connection'}</span></footer>
    </main>
  </div>
}

function AuthPage({ onSuccess }) {
  const [register, setRegister] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const { data } = await api.post(`/api/auth/${register ? 'register' : 'login'}`, { name, email, password })
      onSuccess(data)
    } catch (e) { setError(e.response?.data?.error || 'Unable to connect. Please try again.') }
    finally { setBusy(false) }
  }
  return <div className="auth-page"><div className="auth-card">
    <a className="brand auth-brand" href="#"><span className="brand-mark"><Sparkles size={19} /></span><span className="brand-copy"><b>autopilot</b><small>YOUR CAMPUS, IN SYNC</small></span></a>
    <div className="auth-intro"><span className="eyebrow">YOUR SMART CAMPUS ASSISTANT</span><h1>{register ? 'Make room for what matters.' : 'Welcome back.'}</h1><p>{register ? 'Create your account and let the busywork take care of itself.' : 'Sign in to pick up where you left off.'}</p></div>
    <form onSubmit={submit} className="auth-form">
      {register && <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={120} /></label>}
      <label>Email address<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
      <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={register ? 'new-password' : 'current-password'} minLength={8} required /></label>
      {error && <p className="inline-error">{error}</p>}
      <button className="primary-button full-button" disabled={busy}>{busy && <LoaderCircle size={16} className="spin" />}{register ? 'Create account' : 'Sign in'}<ChevronRight size={17} /></button>
    </form>
    <p className="auth-toggle">{register ? 'Already have an account?' : 'New to Autopilot?'} <button onClick={() => { setRegister(!register); setError('') }}>{register ? 'Sign in' : 'Create an account'}</button></p>
    <div className="auth-security"><ShieldCheck size={15} /> Your data is private and only visible to you.</div>
  </div><div className="auth-note">A little more focus. A lot less admin.</div></div>
}

function PageContent({ page, user, dashboard, tasks, events, automations, refresh, setPage }) {
  if (page === 'assistant') return <AssistantPage refresh={refresh} />
  if (page === 'tasks') return <TasksPage tasks={tasks} refresh={refresh} />
  if (page === 'events') return <EventsPage events={events} tasks={tasks} />
  if (page === 'history') return <HistoryPage automations={automations} />
  if (page === 'analytics') return <AnalyticsPage dashboard={dashboard} automations={automations} />
  if (page === 'email') return <EmailPage setPage={setPage} automations={automations} refresh={refresh} />
  if (page === 'files') return <FilesPage setPage={setPage} />
  if (page === 'settings') return <SettingsPage user={user} />
  return <DashboardPage user={user} dashboard={dashboard} tasks={tasks} automations={automations} refresh={refresh} setPage={setPage} />
}

function DashboardPage({ user, dashboard, tasks, automations, refresh, setPage }) {
  const [instruction, setInstruction] = useState('')
  const [lastInstruction, setLastInstruction] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  async function automate(event, retryInstruction) {
    event?.preventDefault()
    const request = (retryInstruction || instruction).trim()
    if (!request) return
    setSending(true); setError(''); setResult('')
    try {
      const { data } = await api.post('/api/automations', { instruction: request })
      setResult(data.automation.status === 'completed' ? 'Task understood and added to your workspace.' : 'Plan prepared. External actions are waiting for your approval.')
      setLastInstruction('')
      setInstruction('')
      await refresh()
    } catch (e) {
      setLastInstruction(request)
      setError(e.response?.data?.error || 'The automation could not be completed.')
      await refresh()
    }
    finally { setSending(false) }
  }
  const firstName = user?.name?.split(' ')[0] || 'there'
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const metrics = [
    { label: 'Tasks in your list', value: dashboard?.totalTasks ?? '—', icon: ListChecks, note: `${dashboard?.pendingTasks ?? 0} still to do` },
    { label: 'Completed', value: dashboard?.completedTasks ?? '—', icon: CheckCircle2, note: 'You’re making progress' },
    { label: 'Automations run', value: dashboard?.totalAutomations ?? '—', icon: Sparkles, note: `${dashboard?.pendingApprovals ?? 0} awaiting approval` },
    { label: 'Estimated time saved', value: formatMinutes(dashboard?.estimatedTimeSavedMinutes), icon: Clock3, note: 'Based on completed automations' },
  ]
  return <div className="dashboard-page">
    <div className="welcome-row"><div><div className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div><h1>{greeting}, {firstName}<span className="greeting-dot">.</span></h1><p>A little less admin, a little more room for what matters.</p></div><button className="secondary-button" onClick={() => setPage('assistant')}><Sparkles size={16} /> Open assistant</button></div>
    <section className="assistant-composer">
      <div className="composer-label"><span className="composer-icon"><Sparkles size={18} /></span><div><b>What would you like me to handle today?</b><small>Tell me what’s on your plate. I’ll turn it into an organized plan.</small></div></div>
      <form onSubmit={automate}><textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. Add my database assignment due December 15 to my task list…" maxLength={4000} rows={2} /><div className="composer-bottom"><span>AI will review your request before taking action.</span><button className="primary-button" disabled={sending || !instruction.trim()}>{sending ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{sending ? 'Working…' : 'Automate task'}<ArrowUpRight size={15} /></button></div></form>
      {error && <div className="inline-error composer-message">{error}{lastInstruction && <button className="text-button" disabled={sending} onClick={(event) => automate(event, lastInstruction)}>Retry</button>}</div>}{result && <div className="inline-success composer-message"><CheckCircle2 size={16} />{result}</div>}
      <div className="prompt-suggestions">{['Organize my assignment deadlines', 'Create a study plan for next week', 'Add a reminder for my project team'].map((text) => <button key={text} onClick={() => setInstruction(text)}>{text}<ArrowUpRight size={13} /></button>)}</div>
    </section>
    <div className="metric-grid">{metrics.map(({ label, value, icon: Icon, note }) => <article className="metric-card" key={label}><div className="metric-top"><span>{label}</span><Icon size={17} /></div><strong>{value}</strong><small>{note}</small></article>)}</div>
    <div className="dashboard-columns">
      <section className="surface-card"><SectionHeading title="Coming up" subtitle="Your next deadlines" action={<button className="link-button" onClick={() => setPage('tasks')}>View all <ArrowUpRight size={14} /></button>} />
        {tasks.filter((task) => !task.completed).slice(0, 4).length ? <div className="upcoming-list">{tasks.filter((task) => !task.completed).slice(0, 4).map((task) => <div className="upcoming-row" key={task._id}><span className="upcoming-icon"><FileText size={17} /></span><span className="upcoming-copy"><b>{task.title}</b><small>{task.subject || 'Assignment'}{task.deadline ? ` · Due ${formatDate(task.deadline)}` : ''}</small></span><PriorityBadge value={task.priority} /></div>)}</div> : <EmptyState icon={CalendarDays} title="Nothing due just yet" text="Add a task or ask the assistant to organize your deadlines." />}
      </section>
      <section className="surface-card"><SectionHeading title="Recent activity" subtitle="Your latest automations" action={<button className="link-button" onClick={() => setPage('history')}>See history <ArrowUpRight size={14} /></button>} />
        {automations.slice(0, 4).length ? <div className="activity-list">{automations.slice(0, 4).map((item) => <ActivityRow key={item._id} item={item} />)}</div> : <EmptyState icon={Activity} title="Your activity will show up here" text="Run an automation to see it in your timeline." />}
      </section>
    </div>
    <div className="trust-note"><ShieldCheck size={16} /><span>You’re in control. Email and other external actions always wait for your confirmation.</span></div>
  </div>
}

function AssistantPage({ refresh }) {
  const [instruction, setInstruction] = useState('')
  const [items, setItems] = useState([])
  const [lastInstruction, setLastInstruction] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  async function submit(event, retryInstruction) {
    event?.preventDefault()
    const request = (retryInstruction || instruction).trim()
    if (!request) return
    setItems((old) => [...old, { kind: 'user', text: request }, { kind: 'progress' }])
    setInstruction(''); setSending(true); setError('')
    try {
      const { data } = await api.post('/api/automations', { instruction: request })
      setItems((old) => [...old.filter((item) => item.kind !== 'progress'), { kind: 'result', data }])
      setLastInstruction('')
      await refresh()
    } catch (e) {
      setItems((old) => old.filter((item) => item.kind !== 'progress'))
      setLastInstruction(request)
      setError(e.response?.data?.error || 'Could not complete the request.')
      await refresh()
    } finally { setSending(false) }
  }
  return <div className="module-page assistant-module">
    <PageIntro eyebrow="AI TASK ASSISTANT" title="Let’s get it handled." text="Describe what you need in plain language. Your assistant turns it into a clear, reviewable action plan." />
    <div className="chat-panel">
      <div className="chat-header"><span className="assistant-avatar"><Sparkles size={17} /></span><div><b>Campus assistant</b><small><i className="status-dot online" /> Powered by Groq AI</small></div><span className="private-label"><ShieldCheck size={14} /> Private</span></div>
      <div className="chat-messages">
        {!items.length && <div className="chat-welcome"><div className="welcome-sparkle"><Sparkles size={23} /></div><h2>What can I take off your plate?</h2><p>Try one of these or tell me in your own words.</p><div className="chat-examples">{['Add my algorithms assignment due Friday', 'Plan study sessions for my biology exam', 'Remind my team about our project review'].map((text) => <button key={text} onClick={() => setInstruction(text)}>{text}<ArrowUpRight size={14} /></button>)}</div></div>}
        {items.map((item, index) => item.kind === 'user' ? <div className="chat-user" key={index}><span>{item.text}</span></div> :
          item.kind === 'progress' ? <div className="chat-progress" key={index}><LoaderCircle size={17} className="spin" /> Understanding request and preparing a safe action plan…</div> :
          <AutomationResult key={index} data={item.data} refresh={refresh} />)}
      </div>
      <form className="chat-composer" onSubmit={submit}><textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Tell me what you need help with…" rows={2} maxLength={4000} disabled={sending} /><div><span>AI-generated actions are validated before execution.</span><button className="primary-button" disabled={sending || !instruction.trim()}>{sending ? <LoaderCircle size={16} className="spin" /> : <Send size={15} />} Send</button></div></form>
      {error && <div className="inline-error chat-error">{error}{lastInstruction && <button className="text-button" disabled={sending} onClick={(event) => submit(event, lastInstruction)}>Retry</button>}</div>}
    </div>
    <div className="privacy-callout"><ShieldCheck size={17} /><div><b>You stay in control</b><span>Tasks can be added to your workspace automatically. Emails and other external actions require your approval.</span></div></div>
  </div>
}

function AutomationResult({ data, refresh }) {
  const { automation, plan, actions } = data
  const [localActions, setLocalActions] = useState(actions)
  const [approving, setApproving] = useState(null)
  const [approvalError, setApprovalError] = useState('')
  async function approve(index) {
    setApproving(index)
    setApprovalError('')
    try {
      await api.post(`/api/automations/${automation._id}/actions/${index}/approve`)
      setLocalActions((current) => current.map((action, actionIndex) =>
        actionIndex === index ? { ...action, status: 'completed' } : action))
      await refresh()
    } catch (e) {
      setApprovalError(e.response?.data?.error || 'Could not approve this action.')
    } finally {
      setApproving(null)
    }
  }
  const steps = [
    ['Instruction understood', true],
    [`Classified as ${plan.task_type.replaceAll('_', ' ')}`, true],
    ['Created a structured action plan', true],
    ...localActions.map((action) => [`${action.type.replaceAll('_', ' ')} · ${action.destination}`, action.status === 'completed']),
  ]
  return <div className="assistant-result"><div className="result-heading"><span className={automation.status === 'completed' ? 'result-check' : 'result-pending'}>{automation.status === 'completed' ? <Check size={16} /> : <Clock3 size={16} />}</span><div><b>{automation.status === 'completed' ? 'Done — I’ve got it.' : 'Your plan is ready for review.'}</b><small>{plan.title}</small></div></div>
    <div className="timeline">{steps.map(([label, complete], index) => <div className="timeline-row" key={index}><span className={complete ? 'timeline-check done' : 'timeline-check'}>{complete ? <Check size={12} /> : index + 1}</span><span>{label}</span></div>)}</div>
    {localActions.some((action) => action.status === 'pending_approval' && action.type !== 'prepare_email') && <div className="approval-actions">{localActions.map((action, index) => action.status === 'pending_approval' && action.type !== 'prepare_email' ? <button className="secondary-button" disabled={approving !== null} key={index} onClick={() => approve(index)}>{approving === index ? 'Saving…' : 'Approve & save'}</button> : null)}</div>}
    {approvalError && <div className="inline-error">{approvalError}</div>}
    <div className="result-meta"><span>Priority <PriorityBadge value={plan.priority} /></span>{plan.deadline && <span>Due {formatDate(plan.deadline)}</span>}<span>{new Date(automation.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></div>
  </div>
}

function TasksPage({ tasks, refresh }) {
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [subject, setSubject] = useState('')
  const [deadline, setDeadline] = useState('')
  const [error, setError] = useState('')
  async function addTask(event) {
    event.preventDefault()
    setError('')
    try {
      await api.post('/api/tasks', { title, subject, deadline, priority: 'medium' })
      setTitle(''); setSubject(''); setDeadline(''); setAdding(false)
      await refresh()
    } catch (e) { setError(e.response?.data?.error || 'Could not add task.') }
  }
  async function toggle(task) {
    try { await api.patch(`/api/tasks/${task._id}`, { completed: !task.completed }); await refresh() }
    catch (e) { setError(e.response?.data?.error || 'Could not update task.') }
  }
  const active = tasks.filter((task) => !task.completed)
  const complete = tasks.filter((task) => task.completed)
  return <div className="module-page"><PageIntro eyebrow="ASSIGNMENT MANAGER" title="Your work, in one place." text="Keep track of assignments and follow through at your own pace." action={<button className="primary-button" onClick={() => setAdding(!adding)}>{adding ? <X size={16} /> : <Plus size={16} />}{adding ? 'Cancel' : 'Add assignment'}</button>} />
    {error && <div className="error-banner">{error}</div>}
    {adding && <form className="surface-card task-form" onSubmit={addTask}><label>Assignment title<input autoFocus required maxLength={240} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Database design report" /></label><label>Course / subject<input maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Database Systems" /></label><label>Due date<input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label><button className="primary-button">Save assignment</button></form>}
    <div className="task-counts"><span><b>{active.length}</b> Open</span><span><b>{complete.length}</b> Completed</span></div>
    <section className="surface-card"><SectionHeading title="In progress" subtitle="Your upcoming coursework" />{active.length ? active.map((task) => <TaskRow key={task._id} task={task} toggle={toggle} />) : <EmptyState icon={CheckCircle2} title="All caught up" text="Add an assignment or ask the AI assistant to create one." />}</section>
    {complete.length > 0 && <section className="surface-card"><SectionHeading title="Completed" subtitle="Nice work getting these done" />{complete.map((task) => <TaskRow key={task._id} task={task} toggle={toggle} />)}</section>}
  </div>
}

function TaskRow({ task, toggle }) {
  return <div className={`task-line ${task.completed ? 'is-complete' : ''}`}><button className={`task-check ${task.completed ? 'checked' : ''}`} aria-label={task.completed ? 'Mark incomplete' : 'Mark completed'} onClick={() => toggle(task)}>{task.completed && <Check size={14} />}</button><div className="task-line-copy"><b>{task.title}</b><small>{task.subject || 'Assignment'}{task.deadline ? ` · Due ${formatDate(task.deadline)}` : ''}</small></div><PriorityBadge value={task.priority} /></div>
}

function EventsPage({ events, tasks }) {
  const [month, setMonth] = useState(() => {
    const today = new Date()
    return new Date(today.getFullYear(), today.getMonth(), 1)
  })
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1)
  const gridStart = new Date(monthStart)
  gridStart.setDate(1 - monthStart.getDay())
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart)
    date.setDate(gridStart.getDate() + index)
    return date
  })
  const itemsByDate = new Map()
  function addCalendarItem(date, item) {
    if (!date) return
    const existing = itemsByDate.get(date) || []
    if (!existing.some((entry) => entry.kind === item.kind && entry.title === item.title)) {
      itemsByDate.set(date, [...existing, item])
    }
  }
  for (const event of events) {
    if (!event.date) continue
    addCalendarItem(event.date, { id: event._id, title: event.title, kind: 'event' })
  }
  for (const task of tasks) {
    if (!task.deadline || task.completed) continue
    addCalendarItem(task.deadline, { id: task._id, title: task.title, kind: 'task' })
  }
  const todayKey = toDateKey(new Date())
  const monthLabel = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

  function moveMonth(offset) {
    setMonth(new Date(month.getFullYear(), month.getMonth() + offset, 1))
  }

  return <div className="module-page"><PageIntro eyebrow="EVENTS & DEADLINES" title="Your campus calendar." text="See campus events and assignment deadlines together in one monthly calendar." />
    <section className="calendar-card">
      <div className="calendar-toolbar">
        <div><h2>{monthLabel}</h2><span><i className="event-dot" /> Events <i className="task-dot" /> Assignment deadlines</span></div>
        <div className="calendar-controls">
          <button className="secondary-button" onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Today</button>
          <button className="icon-button" aria-label="Previous month" onClick={() => moveMonth(-1)}><ChevronLeft size={18} /></button>
          <button className="icon-button" aria-label="Next month" onClick={() => moveMonth(1)}><ChevronRight size={18} /></button>
        </div>
      </div>
      <div className="calendar-grid calendar-weekdays">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <div key={day}>{day}</div>)}</div>
      <div className="calendar-grid calendar-days">
        {days.map((date) => {
          const key = toDateKey(date)
          const items = itemsByDate.get(key) || []
          const outside = date.getMonth() !== month.getMonth()
          return <div className={`calendar-day ${outside ? 'outside' : ''} ${key === todayKey ? 'today' : ''}`} key={key}>
            <span className="calendar-date">{date.getDate()}</span>
            <div className="calendar-items">{items.slice(0, 3).map((item) =>
              <span className={`calendar-item ${item.kind}`} key={`${item.kind}-${item.id}`} title={item.title}>{item.title}</span>)}
              {items.length > 3 && <span className="calendar-more">+{items.length - 3} more</span>}
            </div>
          </div>
        })}
      </div>
    </section>
  </div>
}

function HistoryPage({ automations }) {
  return <div className="module-page"><PageIntro eyebrow="AUTOMATION HISTORY" title="A clear record of what got done." text="Review your requests, classifications and actions." />
    <section className="surface-card"><SectionHeading title="All activity" subtitle={`${automations.length} automations recorded`} />{automations.length ? automations.map((item) => <ActivityRow key={item._id} item={item} detailed />) : <EmptyState icon={Activity} title="No automations yet" text="Your completed and pending actions will be recorded here." />}</section>
  </div>
}

function AnalyticsPage({ dashboard, automations }) {
  const totals = [
    ['Total automations', dashboard?.totalAutomations ?? '—', Sparkles],
    ['Tasks organized', dashboard?.totalTasks ?? '—', ListChecks],
    ['Successfully completed', automations.filter((item) => item.status === 'completed').length, CheckCircle2],
    ['Estimated time saved', formatMinutes(dashboard?.estimatedTimeSavedMinutes), Clock3],
  ]
  return <div className="module-page"><PageIntro eyebrow="ANALYTICS" title="Small wins add up." text="A transparent look at the time you’ve reclaimed. Time saved is an estimate based on completed automations." />
    <div className="metric-grid analytics-grid">{totals.map(([label, value, Icon]) => <article className="metric-card" key={label}><div className="metric-top"><span>{label}</span><Icon size={17} /></div><strong>{value}</strong><small>Calculated from your account activity</small></article>)}</div>
    <section className="surface-card"><SectionHeading title="How time saved is estimated" /><p className="body-copy">Each completed task automation is estimated to replace about five minutes of manual organization. Pending approvals and failed actions are excluded. This is an estimate, not a time tracker.</p></section>
  </div>
}

function EmailPage({ setPage, automations, refresh }) {
  const [gmail, setGmail] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState({})
  const pending = automations.flatMap((automation) =>
    (automation.actions || []).map((action, index) => ({ automation, action, index }))
      .filter(({ action }) => action.type === 'prepare_email' && action.status === 'pending_approval'))
  const pendingWorkspaceActions = automations.flatMap((automation) =>
    (automation.actions || []).map((action, index) => ({ automation, action, index }))
      .filter(({ action }) => action.type !== 'prepare_email' && action.status === 'pending_approval'))

  useEffect(() => {
    api.get('/api/integrations/gmail/status')
      .then(({ data }) => setGmail(data))
      .catch((e) => setError(e.response?.data?.error || 'Could not load Gmail status.'))
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('gmail') === 'connected') {
      setGmail((current) => ({ ...current, connected: true }))
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('gmail') === 'error') {
      setError('Gmail authorization failed. Please try again.')
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  async function connect() {
    setBusy(true); setError('')
    try {
      const { data } = await api.get('/api/integrations/gmail/connect')
      window.location.assign(data.url)
    } catch (e) {
      setError(e.response?.data?.error || 'Could not start Gmail authorization.')
      setBusy(false)
    }
  }

  async function disconnect() {
    setBusy(true); setError('')
    try {
      await api.delete('/api/integrations/gmail')
      setGmail((current) => ({ ...current, connected: false, email: '' }))
    } catch (e) {
      setError(e.response?.data?.error || 'Could not disconnect Gmail.')
    } finally { setBusy(false) }
  }

  async function sendEmail(event, automation, index) {
    event.preventDefault()
    const draft = drafts[`${automation._id}-${index}`] || {}
    setBusy(true); setError('')
    try {
      await api.post(`/api/automations/${automation._id}/actions/${index}/send`, draft)
      setDrafts((current) => ({ ...current, [`${automation._id}-${index}`]: {} }))
      await refresh()
    } catch (e) {
      setError(e.response?.data?.error || 'Could not send the email.')
    } finally { setBusy(false) }
  }

  async function approveWorkspaceAction(automation, index) {
    setBusy(true); setError('')
    try {
      await api.post(`/api/automations/${automation._id}/actions/${index}/approve`)
      await refresh()
    } catch (e) {
      setError(e.response?.data?.error || 'Could not approve this action.')
    } finally { setBusy(false) }
  }

  function updateDraft(key, field, value) {
    setDrafts((current) => ({ ...current, [key]: { ...current[key], [field]: value } }))
  }

  return <div className="module-page"><PageIntro eyebrow="EMAIL AUTOMATION" title="Email, with your permission." text="Connect Gmail, review each draft, and approve sending." />
    {error && <div className="error-banner">{error}</div>}
    <section className="integration-card"><span className="integration-icon"><Inbox size={20} /></span><div className="integration-copy"><b>Gmail connection</b><span>{gmail?.connected ? `Connected as ${gmail.email}` : gmail?.configured ? 'Authorize this workspace to send email through your Gmail account.' : 'Google OAuth credentials are not configured on the backend yet.'}</span></div><span className="integration-status"><i /> {gmail?.connected ? 'Connected' : 'Not connected'}</span>{gmail?.connected ? <button className="secondary-button" disabled={busy} onClick={disconnect}>Disconnect</button> : <button className="primary-button" disabled={busy || !gmail?.configured} onClick={connect}>{busy ? 'Connecting…' : 'Connect Gmail'}</button>}</section>
    <section className="surface-card"><SectionHeading title="Pending email approvals" subtitle={`${pending.length} email action${pending.length === 1 ? '' : 's'} waiting`} />
      {pending.length ? pending.map(({ automation, action, index }) => {
        const key = `${automation._id}-${index}`
        const draft = drafts[key] || {}
        return <form className="task-form" key={key} onSubmit={(event) => sendEmail(event, automation, index)}>
          <b>{action.details}</b>
          <label>Recipient<input type="email" required value={draft.to || ''} onChange={(e) => updateDraft(key, 'to', e.target.value)} /></label>
          <label>Subject<input required maxLength={998} value={draft.subject || ''} onChange={(e) => updateDraft(key, 'subject', e.target.value)} /></label>
          <label>Message<textarea required maxLength={10000} rows={5} value={draft.body || ''} onChange={(e) => updateDraft(key, 'body', e.target.value)} /></label>
          <button className="primary-button" disabled={busy || !gmail?.connected}>{busy ? 'Sending…' : 'Approve & send'}</button>
        </form>
      }) : <EmptyState icon={CheckCircle2} title="No emails waiting" text="Email actions created by the assistant will appear here for approval." />}
    </section>
    <section className="surface-card"><SectionHeading title="Pending workspace approvals" subtitle={`${pendingWorkspaceActions.length} action${pendingWorkspaceActions.length === 1 ? '' : 's'} waiting`} />
      {pendingWorkspaceActions.length ? pendingWorkspaceActions.map(({ automation, action, index }) =>
        <div className="task-line" key={`${automation._id}-${index}`}><div className="task-line-copy"><b>{action.title || action.details}</b><small>{action.type.replaceAll('_', ' ')} · {action.date || action.deadline || 'Date to be confirmed'}</small></div><button className="secondary-button" disabled={busy} onClick={() => approveWorkspaceAction(automation, index)}>{busy ? 'Saving…' : 'Approve & save'}</button></div>) :
        <EmptyState icon={CheckCircle2} title="No workspace actions waiting" text="Event and task actions that require approval will appear here." />}
    </section>
    <div className="trust-note"><ShieldCheck size={16} /><span>No email is sent automatically. Each message requires your explicit approval.</span></div>
  </div>
}

function FilesPage({ setPage }) {
  const [documents, setDocuments] = useState([])
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function loadDocuments() {
    try {
      const { data } = await api.get('/api/documents')
      setDocuments(data)
    } catch (e) {
      setError(e.response?.data?.error || 'Could not load documents.')
    }
  }

  useEffect(() => { loadDocuments() }, [])

  async function upload(event) {
    event.preventDefault()
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const form = new FormData()
      form.append('file', file)
      await api.post('/api/documents', form, { headers: { 'Content-Type': 'multipart/form-data' } })
      setFile(null)
      event.target.reset()
      await loadDocuments()
    } catch (e) {
      setError(e.response?.data?.error || 'Could not process this document.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="module-page"><PageIntro eyebrow="FILE ORGANIZER" title="Keep campus files in order." text="Upload campus notices and announcements. The assistant extracts dates and classifies their purpose." />
    {error && <div className="error-banner">{error}</div>}
    <form className="surface-card task-form" onSubmit={upload}>
      <label>Campus document<input type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" required onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
      <p className="body-copy">PDF, DOCX, or TXT up to 10 MB. Text stays private to your account.</p>
      <button className="primary-button" disabled={busy || !file}>{busy ? <LoaderCircle size={16} className="spin" /> : <Upload size={16} />}{busy ? 'Processing…' : 'Upload & analyze'}</button>
    </form>
    <section className="surface-card"><SectionHeading title="Processed documents" subtitle={`${documents.length} document${documents.length === 1 ? '' : 's'} in your workspace`} />
      {documents.length ? documents.map((document) =>
        <div className="task-line" key={document._id}><span className="upcoming-icon"><FileText size={17} /></span><div className="task-line-copy"><b>{document.filename}</b><small>{document.category} · {Math.round(document.confidence * 100)}% confidence · {document.status.replaceAll('_', ' ')}</small>{document.extracted?.importantDates?.length > 0 && <small>Dates: {document.extracted.importantDates.join(', ')}</small>}</div></div>) :
        <EmptyState icon={FileText} title="No documents yet" text="Upload a campus notice to classify it and extract important dates." />}
    </section>
    <div className="trust-note"><ShieldCheck size={16} /><span>Documents are stored with your account and are never sent to an external AI service.</span></div>
  </div>
}

function SettingsPage({ user }) {
  const [health, setHealth] = useState(null)
  const [healthError, setHealthError] = useState('')
  useEffect(() => { api.get('/api/health').then(({ data }) => setHealth(data)).catch((e) => setHealthError(e.response?.data?.error || 'API not reachable')) }, [])
  return <div className="module-page"><PageIntro eyebrow="SETTINGS" title="Your account & connections." text="Your account details are private to your workspace." />
    <section className="surface-card settings-card"><SectionHeading title="Account" subtitle="Signed in as" /><div className="setting-row"><span>Name</span><b>{user?.name}</b></div><div className="setting-row"><span>Email</span><b>{user?.email}</b></div></section>
    <section className="surface-card settings-card"><SectionHeading title="AI & data services" subtitle="Connection status reported by the backend" /><div className="setting-row"><span>API</span><b>{healthError || (health?.status === 'ok' ? 'Connected' : 'Checking…')}</b></div><div className="setting-row"><span>MongoDB</span><b>{health?.database || 'Checking…'}</b></div><div className="setting-row"><span>Groq</span><b>{health ? health.groqConfigured ? 'Configured' : 'API key required' : 'Checking…'}</b></div></section>
    <div className="setup-hint"><ShieldCheck size={16} /><span>Integration secrets are stored on the backend, never in the browser. Ask your administrator to configure MongoDB Atlas and Groq API credentials.</span></div>
  </div>
}

function ActivityRow({ item, detailed = false }) {
  const status = item.status || 'failed'
  return <div className={`activity-row ${detailed ? 'activity-detailed' : ''}`}><span className={`activity-status ${status}`}><StatusIcon status={status} /></span><div className="activity-copy"><b>{item.instruction}</b><small>{item.taskType?.replaceAll('_', ' ')} · {new Date(item.createdAt).toLocaleString()}</small>{detailed && <div className="activity-actions">{(item.actions || []).map((action, index) => <span key={index}>{action.type.replaceAll('_', ' ')} · {action.destination} · {action.status}</span>)}</div>}</div><StatusBadge value={status} /></div>
}
function StatusIcon({ status }) { return status === 'completed' ? <CheckCircle2 size={17} /> : status === 'pending_approval' ? <Clock3 size={17} /> : <X size={17} /> }
function StatusBadge({ value }) { const labels = { completed: 'Completed', pending_approval: 'Pending approval', failed: 'Failed' }; return <span className={`status-badge ${value}`}>{labels[value] || value}</span> }
function PriorityBadge({ value }) { const label = value || 'medium'; return <span className={`priority-badge ${label}`}>{label}</span> }
function formatMinutes(minutes = 0) { const value = Number(minutes) || 0; return value < 60 ? `${value} min` : `${Math.floor(value / 60)}h ${value % 60 ? `${value % 60}m` : ''}`.trim() }
function formatDate(value) { const date = new Date(`${value}T12:00:00`); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) }
function toDateKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }
function PageIntro({ eyebrow, title, text, action }) { return <div className="page-intro"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{text}</p></div>{action}</div> }
function SectionHeading({ title, subtitle, action }) { return <div className="section-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div> }
function EmptyState({ icon: Icon, title, text }) { return <div className="empty-state"><span><Icon size={19} /></span><b>{title}</b><p>{text}</p></div> }

createRoot(document.getElementById('app')).render(<App />)
