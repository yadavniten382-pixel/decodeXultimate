import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  Search,
  Target,
  Trash2,
  Wallet,
} from 'lucide-react'
import { jsPDF } from 'jspdf'
import type {
  PersonalFinanceEntry,
  PersonalFinanceEntryType,
  PersonalFinanceRecurringRule,
} from '../types/database.types'
import type { FinanceData, FinanceEntryInput } from '../types/personal-finance.types'
import { useAuth } from '../hooks/useAuth'
import { getErrorMessage } from '../lib/errorMessage'
import { formatCurrency } from '../lib/formatCurrency'
import {
  deletePersonalFinanceRecord,
  loadPersonalFinanceData,
  savePersonalFinanceBudget,
  savePersonalFinanceEntry,
  saveRecurringRule,
  saveSavingsContribution,
  saveSavingsGoal,
} from '../services/personal-finance.service'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Field } from '../components/ui/Field'
import { Modal } from '../components/ui/Modal'

type FinanceTab = 'overview' | 'income' | 'expenses' | 'budgets' | 'goals' | 'reports'
type Period = 'this_month' | 'last_month' | 'last_3_months' | 'this_year' | 'custom'
type SortOrder = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc' | 'title_asc'
type EntryDraft = {
  title: string
  source: string
  amount: string
  category: string
  entry_date: string
  payment_method: string
  description: string
  frequency: '' | 'weekly' | 'monthly' | 'yearly'
  ends_on: string
}
type DeletableTable =
  | 'personal_finance_entries'
  | 'personal_finance_recurring_rules'
  | 'personal_finance_budgets'
  | 'savings_goals'
  | 'savings_goal_contributions'
type DeleteTarget = { table: DeletableTable; id: string; label: string }

const TABS: Array<{ id: FinanceTab; label: string }> = [
  { id: 'overview', label: 'Financial Overview' },
  { id: 'income', label: 'Income' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'budgets', label: 'Budgets' },
  { id: 'goals', label: 'Savings Goals' },
  { id: 'reports', label: 'Financial Reports' },
]

const INCOME_CATEGORIES = [
  'Salary',
  'Business Income',
  'Freelancing',
  'Rental Income',
  'Investment Returns',
  'Interest',
  'Commission',
  'Gifts',
  'Other Income',
]
const EXPENSE_CATEGORIES = [
  'Food and Groceries',
  'Transportation',
  'Housing and Rent',
  'Education',
  'Healthcare',
  'Shopping',
  'Entertainment',
  'Electricity and Bills',
  'Internet and Mobile',
  'Travel',
  'Personal Care',
  'Family Expenses',
  'Other Expenses',
]
const PAYMENT_METHODS = ['Cash', 'Bank transfer', 'Card', 'Digital wallet', 'Other']
const EMPTY_DATA: FinanceData = { entries: [], recurringRules: [], budgets: [], goals: [], contributions: [] }

function kathmanduToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function monthStart(value: string) {
  return `${value.slice(0, 7)}-01`
}

function monthOffset(value: string, offset: number) {
  const [year, month] = value.slice(0, 7).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10)
}

function sumMoney<T extends { amount: number }>(items: T[]) {
  return items.reduce((total, item) => total + Math.round(item.amount * 100), 0) / 100
}

function subtractMoney(left: number, right: number) {
  return (Math.round(left * 100) - Math.round(right * 100)) / 100
}

function periodRange(period: Period, today: string, from: string, to: string) {
  const currentMonth = monthStart(today)
  if (period === 'custom') return { from, to }
  if (period === 'last_month') {
    const start = monthOffset(today, -1)
    return { from: start, to: new Date(Date.parse(`${currentMonth}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) }
  }
  if (period === 'last_3_months') return { from: monthOffset(today, -2), to: today }
  if (period === 'this_year') return { from: `${today.slice(0, 4)}-01-01`, to: today }
  return { from: currentMonth, to: today }
}

function formatDate(value: string | null) {
  if (!value) return 'No target date'
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    .format(new Date(`${value.slice(0, 10)}T00:00:00`))
}

function getEntryDraft(type: PersonalFinanceEntryType, entry?: PersonalFinanceEntry, rule?: PersonalFinanceRecurringRule): EntryDraft {
  const record = entry ?? rule
  return {
    title: record?.title ?? '',
    source: record?.source ?? '',
    amount: record ? String(record.amount) : '',
    category: record?.category ?? '',
    entry_date: entry?.entry_date ?? rule?.starts_on ?? kathmanduToday(),
    payment_method: record?.payment_method ?? 'Other',
    description: record?.description ?? '',
    frequency: rule?.frequency ?? '',
    ends_on: rule?.ends_on ?? '',
  }
}

function SelectField({
  label,
  value,
  onChange,
  children,
  name,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
  name: string
}) {
  return (
    <label className="field" htmlFor={name}>
      <span className="field__label">{label}</span>
      <select className="field__input" id={name} onChange={(event) => onChange(event.target.value)} value={value}>
        {children}
      </select>
    </label>
  )
}

function SummaryCard({ label, value, tone = '', foot }: { label: string; value: string; tone?: string; foot?: string }) {
  return (
    <Card className="my-finances__summary-card">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
      {foot && <small>{foot}</small>}
    </Card>
  )
}

function downloadFile(filename: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function spreadsheetCell(value: string | number) {
  let text = String(value)
  if (/^[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function buildMonthlyTrend(entries: PersonalFinanceEntry[], today: string) {
  const months = Array.from({ length: 6 }, (_, index) => {
    const month = monthOffset(today, index - 5).slice(0, 7)
    const matching = entries.filter((entry) => entry.entry_date.slice(0, 7) === month)
    return {
      key: month,
      label: new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(`${month}-01T00:00:00`)),
      income: sumMoney(matching.filter((entry) => entry.entry_type === 'income')),
      expense: sumMoney(matching.filter((entry) => entry.entry_type === 'expense')),
    }
  })
  return months
}

function buildDonutGradient(rows: Array<{ category: string; amount: number }>) {
  const total = sumMoney(rows)
  if (!total) return 'conic-gradient(#e9eef6 0deg 360deg)'
  const colors = ['#245da6', '#39a36b', '#e3a73f', '#cb5365', '#8065c5', '#41a5b7', '#8391a8']
  let position = 0
  const stops = rows.slice(0, 7).map((row, index) => {
    const start = position
    position += row.amount / total * 360
    return `${colors[index]} ${start}deg ${position}deg`
  })
  return `conic-gradient(${stops.join(', ')})`
}

export function MyFinancesPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = TABS.find(({ id }) => id === searchParams.get('tab'))?.id ?? 'overview'
  const initialEntryType: PersonalFinanceEntryType = initialTab === 'expenses' ? 'expense' : 'income'
  const [tab, setTab] = useState<FinanceTab>(initialTab)
  const [data, setData] = useState<{ userId: string | null; value: FinanceData }>({ userId: null, value: EMPTY_DATA })
  const [loadState, setLoadState] = useState<{ userId: string | null; loading: boolean; error: string }>({
    userId: null,
    loading: true,
    error: '',
  })
  const [reloadId, setReloadId] = useState(0)
  const [notice, setNotice] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [entryType, setEntryType] = useState<PersonalFinanceEntryType>(initialEntryType)
  const [entryDraft, setEntryDraft] = useState<EntryDraft | null>(() => (
    searchParams.get('action') === 'add' && (initialTab === 'income' || initialTab === 'expenses')
      ? getEntryDraft(initialEntryType)
      : null
  ))
  const [editingEntry, setEditingEntry] = useState<PersonalFinanceEntry | null>(null)
  const [editingRule, setEditingRule] = useState<PersonalFinanceRecurringRule | null>(null)
  const [listSearch, setListSearch] = useState('')
  const [listCategory, setListCategory] = useState('')
  const [listSort, setListSort] = useState<SortOrder>('date_desc')
  const [listFrom, setListFrom] = useState('')
  const [listTo, setListTo] = useState('')
  const [overviewPeriod, setOverviewPeriod] = useState<Period>('this_month')
  const [overviewFrom, setOverviewFrom] = useState(monthStart(kathmanduToday()))
  const [overviewTo, setOverviewTo] = useState(kathmanduToday())
  const [budgetMonth, setBudgetMonth] = useState(kathmanduToday().slice(0, 7))
  const [budgetDraft, setBudgetDraft] = useState<{ id: string; category: string; amount: string; month: string } | null>(null)
  const [goalDraft, setGoalDraft] = useState<{ id: string; name: string; target: string; targetDate: string } | null>(null)
  const [contributionDraft, setContributionDraft] = useState<{
    id: string
    goalId: string
    amount: string
    date: string
    notes: string
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [reportFrom, setReportFrom] = useState(monthStart(kathmanduToday()))
  const [reportTo, setReportTo] = useState(kathmanduToday())
  const [reportCategory, setReportCategory] = useState('')
  const userId = user?.id

  useEffect(() => {
    if (searchParams.get('action') !== 'add' || (initialTab !== 'income' && initialTab !== 'expenses')) return
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('action')
      return next
    }, { replace: true })
  }, [initialTab, searchParams, setSearchParams])

  useEffect(() => {
    let active = true
    if (!userId) return () => { active = false }
    loadPersonalFinanceData(userId)
      .then((value) => {
        if (!active) return
        setData({ userId, value })
        setLoadState({ userId, loading: false, error: '' })
      }, (error: unknown) => {
        if (active) {
          setData({ userId, value: EMPTY_DATA })
          setLoadState({
            userId,
            loading: false,
            error: getErrorMessage(error, 'Could not load your finance records.'),
          })
        }
      })
    return () => { active = false }
  }, [userId, reloadId])

  const ownsData = data.userId === user?.id
  const finance = ownsData ? data.value : EMPTY_DATA
  const loading = loadState.loading || Boolean(userId && loadState.userId !== userId)
  const loadError = loadState.userId === userId ? loadState.error : ''
  const financeSchemaMissing = /PGRST202|PGRST205|schema cache/i.test(loadError)
  const canEdit = Boolean(user) && !loading && !loadError
  const canWrite = canEdit && !busy
  const today = kathmanduToday()
  const categoryChoices = useMemo(() => [...new Set([
    ...INCOME_CATEGORIES,
    ...EXPENSE_CATEGORIES,
    ...finance.entries.map((entry) => entry.category),
    ...finance.recurringRules.map((rule) => rule.category),
    ...finance.budgets.map((budget) => budget.category),
  ])].sort((a, b) => a.localeCompare(b)), [finance])

  const overviewRange = periodRange(overviewPeriod, today, overviewFrom, overviewTo)
  const overviewRangeError = overviewRange.from > overviewRange.to
    || (overviewPeriod === 'custom' && (!overviewRange.from || !overviewRange.to))
  const rangeEntries = finance.entries.filter((entry) => (
    !overviewRangeError && entry.entry_date >= overviewRange.from && entry.entry_date <= overviewRange.to
  ))
  const totalIncome = sumMoney(rangeEntries.filter((entry) => entry.entry_type === 'income'))
  const totalExpenses = sumMoney(rangeEntries.filter((entry) => entry.entry_type === 'expense'))
  const currentMonthStart = monthStart(today)
  const currentMonthBudget = sumMoney(finance.budgets.filter((budget) => budget.month_start === currentMonthStart))
  const currentMonthExpenses = sumMoney(finance.entries.filter((entry) => (
    entry.entry_type === 'expense' && entry.entry_date >= currentMonthStart && entry.entry_date < monthOffset(currentMonthStart, 1)
  )))
  const spendingByCategory = groupExpenses(rangeEntries.filter((entry) => entry.entry_type === 'expense'))
  const donutCategories = spendingByCategory.length > 7
    ? [...spendingByCategory.slice(0, 6), {
      category: 'Other',
      amount: sumMoney(spendingByCategory.slice(6)),
    }]
    : spendingByCategory
  const highestSpending = spendingByCategory[0]
  const monthlyTrend = buildMonthlyTrend(finance.entries, today)
  const trendMax = Math.max(1, ...monthlyTrend.flatMap((month) => [month.income, month.expense]))
  const reportEntries = finance.entries
    .filter((entry) => (!reportFrom || entry.entry_date >= reportFrom) && (!reportTo || entry.entry_date <= reportTo))
    .filter((entry) => !reportCategory || entry.category === reportCategory)
    .sort((a, b) => a.entry_date.localeCompare(b.entry_date) || a.title.localeCompare(b.title))
  const reportIncome = sumMoney(reportEntries.filter((entry) => entry.entry_type === 'income'))
  const reportExpenses = sumMoney(reportEntries.filter((entry) => entry.entry_type === 'expense'))
  const previousMonthStart = monthOffset(today, -1)
  const currentMonthEntries = finance.entries.filter((entry) => (
    entry.entry_date >= currentMonthStart && entry.entry_date < monthOffset(today, 1)
  ))
  const previousMonthEntries = finance.entries.filter((entry) => (
    entry.entry_date >= previousMonthStart && entry.entry_date < currentMonthStart
  ))
  const currentMonthIncome = sumMoney(currentMonthEntries.filter((entry) => entry.entry_type === 'income'))
  const currentMonthExpense = sumMoney(currentMonthEntries.filter((entry) => entry.entry_type === 'expense'))
  const previousMonthIncome = sumMoney(previousMonthEntries.filter((entry) => entry.entry_type === 'income'))
  const previousMonthExpense = sumMoney(previousMonthEntries.filter((entry) => entry.entry_type === 'expense'))
  const reportSpendingByCategory = groupExpenses(reportEntries.filter((entry) => entry.entry_type === 'expense'))

  function refresh() {
    setLoadState({ userId: userId ?? null, loading: true, error: '' })
    setReloadId((current) => current + 1)
  }

  function startEntry(type: PersonalFinanceEntryType, entry?: PersonalFinanceEntry, rule?: PersonalFinanceRecurringRule) {
    setEntryType(type)
    setEditingEntry(entry ?? null)
    setEditingRule(rule ?? null)
    setEntryDraft(getEntryDraft(type, entry, rule))
    setActionError('')
  }

  function closeEntry() {
    setEntryDraft(null)
    setEditingEntry(null)
    setEditingRule(null)
    setActionError('')
  }

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !entryDraft || !canWrite) return
    setBusy(true)
    setActionError('')
    try {
      const input: FinanceEntryInput = {
        entry_type: entryType,
        title: entryDraft.title,
        source: entryDraft.source || null,
        amount: Number(entryDraft.amount),
        category: entryDraft.category,
        entry_date: entryDraft.entry_date,
        payment_method: entryDraft.payment_method,
        description: entryDraft.description || null,
        frequency: entryDraft.frequency || null,
        ends_on: entryDraft.ends_on || null,
      }
      if (editingRule) {
        await saveRecurringRule(user.id, {
          ...editingRule,
          title: input.title,
          source: input.source,
          amount: input.amount,
          category: input.category,
          payment_method: input.payment_method,
          description: input.description,
          frequency: input.frequency ?? editingRule.frequency,
          starts_on: input.entry_date,
          next_occurrence: input.entry_date > editingRule.next_occurrence
            ? input.entry_date
            : editingRule.next_occurrence,
          ends_on: input.ends_on,
        })
      } else {
        const result = await savePersonalFinanceEntry(user.id, input, editingEntry?.id)
        if (result.recurring) {
          setNotice(`${entryType === 'income' ? 'Income' : 'Expense'} schedule created. Due entries are generated automatically.`)
        } else {
          setNotice(editingEntry ? 'Finance entry updated.' : `${entryType === 'income' ? 'Income' : 'Expense'} added.`)
        }
      }
      if (editingRule) setNotice('Recurring schedule updated.')
      closeEntry()
      refresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save this finance entry.')
    } finally {
      setBusy(false)
    }
  }

  async function submitBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !budgetDraft || !canWrite) return
    setBusy(true)
    setActionError('')
    try {
      const month = `${budgetDraft.month}-01`
      const duplicate = finance.budgets.find((budget) => (
        budget.id !== budgetDraft.id
        && budget.category === budgetDraft.category.trim()
        && budget.month_start === month
      ))
      if (duplicate) throw new Error('A budget already exists for this category and month. Edit that budget instead.')
      await savePersonalFinanceBudget(user.id, {
        id: budgetDraft.id,
        category: budgetDraft.category,
        month_start: month,
        amount: Number(budgetDraft.amount),
      })
      setBudgetDraft(null)
      setNotice('Monthly budget saved.')
      refresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save this budget.')
    } finally {
      setBusy(false)
    }
  }

  async function submitGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !goalDraft || !canWrite) return
    setBusy(true)
    setActionError('')
    try {
      await saveSavingsGoal(user.id, {
        id: goalDraft.id,
        name: goalDraft.name,
        target_amount: Number(goalDraft.target),
        target_date: goalDraft.targetDate || null,
      })
      setGoalDraft(null)
      setNotice('Savings goal saved.')
      refresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save this savings goal.')
    } finally {
      setBusy(false)
    }
  }

  async function submitContribution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !contributionDraft || !canWrite) return
    setBusy(true)
    setActionError('')
    try {
      await saveSavingsContribution(user.id, {
        id: contributionDraft.id,
        goal_id: contributionDraft.goalId,
        amount: Number(contributionDraft.amount),
        contribution_date: contributionDraft.date,
        notes: contributionDraft.notes,
      })
      setContributionDraft(null)
      setNotice('Savings contribution recorded. It is not counted as an expense.')
      refresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save this contribution.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!user || !deleteTarget || !canWrite) return
    setBusy(true)
    setActionError('')
    try {
      await deletePersonalFinanceRecord(deleteTarget.table, deleteTarget.id, user.id)
      setNotice(`${deleteTarget.label} deleted.`)
      setDeleteTarget(null)
      refresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : `Could not delete ${deleteTarget.label.toLowerCase()}.`)
    } finally {
      setBusy(false)
    }
  }

  function exportSpreadsheet() {
    const rows: Array<Array<string | number>> = [
      ['Date', 'Type', 'Title', 'Source', 'Category', 'Amount (NPR)', 'Payment method', 'Description'],
      ...reportEntries.map((entry) => [
        entry.entry_date,
        entry.entry_type,
        entry.title,
        entry.source ?? '',
        entry.category,
        entry.amount,
        entry.payment_method,
        entry.description ?? '',
      ]),
      [],
      ['Total income (NPR)', reportIncome],
      ['Total expenses (NPR)', reportExpenses],
      ['Net savings (NPR)', subtractMoney(reportIncome, reportExpenses)],
    ]
    const csv = `\uFEFF${rows.map((row) => row.map(spreadsheetCell).join(',')).join('\r\n')}`
    downloadFile('lenden-financial-report.csv', csv, 'text/csv;charset=utf-8')
  }

  function exportPdf() {
    const pdf = new jsPDF({ format: 'a4', unit: 'mm' })
    const left = 16
    const right = 194
    let y = 18
    pdf.setTextColor(16, 42, 86)
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(18)
    pdf.text('LEN_DEN · Financial report', left, y)
    y += 8
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(95, 108, 128)
    pdf.text(`${reportFrom ? formatDate(reportFrom) : 'Any date'} – ${reportTo ? formatDate(reportTo) : 'Any date'}${reportCategory ? ` · ${reportCategory}` : ''}`, left, y)
    y += 10
    pdf.setTextColor(38, 55, 75)
    pdf.text(`Income: ${formatCurrency(reportIncome)}     Expenses: ${formatCurrency(reportExpenses)}     Net: ${formatCurrency(subtractMoney(reportIncome, reportExpenses))}`, left, y)
    y += 10
    pdf.setDrawColor(225, 231, 240)
    pdf.line(left, y, right, y)
    y += 7
    pdf.setFont('helvetica', 'bold')
    pdf.text('Date', left, y)
    pdf.text('Type / description', left + 24, y)
    pdf.text('Category', left + 112, y)
    pdf.text('Amount (NPR)', right, y, { align: 'right' })
    y += 6
    pdf.setFont('helvetica', 'normal')
    for (const entry of reportEntries) {
      const description = pdf.splitTextToSize(entry.title, 82)
      const height = Math.max(6, description.length * 4.5)
      if (y + height > 280) {
        pdf.addPage()
        y = 18
      }
      pdf.text(entry.entry_date, left, y)
      pdf.text(description, left + 24, y)
      pdf.text(pdf.splitTextToSize(entry.category, 38), left + 112, y)
      pdf.text(new Intl.NumberFormat('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(entry.amount), right, y, { align: 'right' })
      y += height + 2
    }
    pdf.save('lenden-financial-report.pdf')
  }

  const activeEntryType = tab === 'income' ? 'income' : 'expense'
  const listEntries = finance.entries
    .filter((entry) => entry.entry_type === activeEntryType)
    .filter((entry) => !listCategory || entry.category === listCategory)
    .filter((entry) => !listFrom || entry.entry_date >= listFrom)
    .filter((entry) => !listTo || entry.entry_date <= listTo)
    .filter((entry) => {
      const query = listSearch.trim().toLocaleLowerCase()
      return !query || [entry.title, entry.source ?? '', entry.category, entry.description ?? '']
        .some((value) => value.toLocaleLowerCase().includes(query))
    })
    .sort((a, b) => {
      if (listSort === 'date_asc') return a.entry_date.localeCompare(b.entry_date)
      if (listSort === 'amount_desc') return b.amount - a.amount
      if (listSort === 'amount_asc') return a.amount - b.amount
      if (listSort === 'title_asc') return a.title.localeCompare(b.title)
      return b.entry_date.localeCompare(a.entry_date)
    })
  const recurringRules = finance.recurringRules.filter((rule) => rule.entry_type === activeEntryType)
  const reportCategories = [...new Set(finance.entries
    .filter((entry) => entry.entry_date >= reportFrom && entry.entry_date <= reportTo)
    .map((entry) => entry.category))].sort((a, b) => a.localeCompare(b))

  return (
    <div className="page-stack my-finances">
      <div className="page-heading my-finances__heading">
        <div>
          <div className="eyebrow"><Wallet aria-hidden="true" size={14} /> PERSONAL FINANCE</div>
          <h1>My Finances</h1>
          <p className="page-heading__description">Income and spending, kept separate from money lent or borrowed.</p>
        </div>
        {(tab === 'income' || tab === 'expenses') && (
          <Button disabled={!canWrite} onClick={() => startEntry(activeEntryType)}>
            <Plus aria-hidden="true" size={17} /> Add {tab === 'income' ? 'Income' : 'Expense'}
          </Button>
        )}
      </div>

      {notice && <p className="people-notice" role="status">{notice}</p>}
      {actionError && <p className="people-form__alert" role="alert">{actionError}</p>}

      <div aria-label="My Finances sections" className="my-finances__tabs" role="tablist">
        {TABS.map(({ id, label }) => (
          <button
            aria-selected={tab === id}
            className={`my-finances__tab${tab === id ? ' my-finances__tab--active' : ''}`}
            id={`finance-tab-${id}`}
            key={id}
            onClick={() => { setTab(id); setNotice(''); setActionError('') }}
            role="tab"
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <Card className="my-finances__state" role="status"><p>Loading your personal finance records…</p></Card>
      ) : loadError ? (
        <Card className="my-finances__state my-finances__state--error">
          <h2>Finance records are unavailable</h2>
          <p role="alert">{loadError}</p>
          <p>{financeSchemaMissing
            ? 'The finance tables are not available through the Supabase API yet. Apply the My Finances migration and refresh the API schema, then retry.'
            : 'Check your connection and account access, then retry. Existing lending and borrowing records are not changed by this module.'}</p>
          <Button onClick={refresh} size="sm" variant="secondary">Try again</Button>
        </Card>
      ) : (
        <>
          {tab === 'overview' && (
            <section aria-labelledby="finance-tab-overview" className="my-finances__panel" role="tabpanel">
              <div className="my-finances__filter-row">
                <SelectField label="Date range" name="finance-overview-period" onChange={(value) => setOverviewPeriod(value as Period)} value={overviewPeriod}>
                  <option value="this_month">This Month</option>
                  <option value="last_month">Last Month</option>
                  <option value="last_3_months">Last 3 Months</option>
                  <option value="this_year">This Year</option>
                  <option value="custom">Custom Date Range</option>
                </SelectField>
                {overviewPeriod === 'custom' && (
                  <>
                    <Field label="From" name="finance-overview-from" onChange={(event) => setOverviewFrom(event.target.value)} type="date" value={overviewFrom} />
                    <Field label="To" name="finance-overview-to" onChange={(event) => setOverviewTo(event.target.value)} type="date" value={overviewTo} />
                  </>
                )}
              </div>
              {overviewRangeError && <p className="people-form__alert" role="alert">Choose both dates and ensure the start date is on or before the end date.</p>}
              <section aria-label="Income and expense summary" className="my-finances__summary-grid">
                <SummaryCard label="Total income" tone="positive" value={formatCurrency(totalIncome)} />
                <SummaryCard label="Total expenses" tone="pending" value={formatCurrency(totalExpenses)} />
                <SummaryCard label="Net savings" tone={totalIncome >= totalExpenses ? 'positive' : 'pending'} value={formatCurrency(subtractMoney(totalIncome, totalExpenses))} />
                <SummaryCard label="Monthly budget" value={formatCurrency(currentMonthBudget)} foot="Current month" />
                <SummaryCard label="Remaining budget" tone={subtractMoney(currentMonthBudget, currentMonthExpenses) >= 0 ? 'positive' : 'pending'} value={formatCurrency(subtractMoney(currentMonthBudget, currentMonthExpenses))} foot="Current month" />
                <SummaryCard label="Highest spending category" value={highestSpending?.category ?? '—'} foot={highestSpending ? formatCurrency(highestSpending.amount) : 'No expenses in this period'} />
              </section>

              <div className="my-finances__chart-grid">
                <Card className="my-finances__chart-card">
                  <header className="my-finances__section-heading"><div><h2>Income vs expenses</h2><p>Last six months · personal records only</p></div></header>
                  {monthlyTrend.every((month) => !month.income && !month.expense) ? (
                    <p className="my-finances__empty">Add income or expenses to see your monthly trend.</p>
                  ) : (
                    <div className="my-finances__bar-chart" role="img" aria-label="Monthly income and expense comparison">
                      {monthlyTrend.map((month) => (
                        <div className="my-finances__bar-month" key={month.key}>
                          <div className="my-finances__bars">
                            <span aria-label={`Income ${formatCurrency(month.income)}`} className="my-finances__bar my-finances__bar--income" style={{ height: `${Math.max(month.income ? 4 : 0, month.income / trendMax * 100)}%` }} title={`Income ${formatCurrency(month.income)}`} />
                            <span aria-label={`Expenses ${formatCurrency(month.expense)}`} className="my-finances__bar my-finances__bar--expense" style={{ height: `${Math.max(month.expense ? 4 : 0, month.expense / trendMax * 100)}%` }} title={`Expenses ${formatCurrency(month.expense)}`} />
                          </div>
                          <span>{month.label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="my-finances__legend"><span><i className="my-finances__legend-dot my-finances__legend-dot--income" /> Income</span><span><i className="my-finances__legend-dot my-finances__legend-dot--expense" /> Expenses</span></div>
                </Card>
                <Card className="my-finances__chart-card">
                  <header className="my-finances__section-heading"><div><h2>Expense breakdown</h2><p>{formatDate(overviewRange.from)} – {formatDate(overviewRange.to)}</p></div></header>
                  {spendingByCategory.length ? (
                    <div className="my-finances__donut-layout">
                      <div aria-label="Expense categories" className="my-finances__donut" role="img" style={{ background: buildDonutGradient(donutCategories) }}><span>{formatCurrency(totalExpenses)}</span></div>
                      <ul className="my-finances__category-legend">
                        {donutCategories.map((row, index) => (
                          <li key={row.category}><i className={`my-finances__legend-dot my-finances__legend-dot--${index}`} /><span>{row.category}</span><strong>{formatCurrency(row.amount)}</strong></li>
                        ))}
                      </ul>
                    </div>
                  ) : <p className="my-finances__empty">No expenses in this date range.</p>}
                </Card>
              </div>

              <Card className="my-finances__recent">
                <header className="my-finances__section-heading"><div><h2>Recent personal transactions</h2><p>Only income and expenses are shown here.</p></div></header>
                <EntryList
                  entries={[...finance.entries].sort((a, b) => b.entry_date.localeCompare(a.entry_date)).slice(0, 5)}
                  empty="No income or expenses yet. Add a record to get started."
                  onDelete={(entry) => setDeleteTarget({ table: 'personal_finance_entries', id: entry.id, label: entry.title })}
                  onEdit={(entry) => startEntry(entry.entry_type, entry)}
                  readOnly={!canWrite}
                />
              </Card>
            </section>
          )}

          {(tab === 'income' || tab === 'expenses') && (
            <section aria-labelledby={`finance-tab-${tab}`} className="my-finances__panel" role="tabpanel">
              <Card className="my-finances__toolbar">
                <label className="financial-search" htmlFor="personal-finance-search">
                  <Search aria-hidden="true" size={17} />
                  <input id="personal-finance-search" onChange={(event) => setListSearch(event.target.value)} placeholder={`Search ${tab}`} type="search" value={listSearch} />
                </label>
                <SelectField label="Category" name="finance-category-filter" onChange={setListCategory} value={listCategory}>
                  <option value="">All categories</option>
                  {categoryChoices.map((category) => <option key={category} value={category}>{category}</option>)}
                </SelectField>
                <SelectField label="Sort by" name="finance-sort" onChange={(value) => setListSort(value as SortOrder)} value={listSort}>
                  <option value="date_desc">Newest first</option>
                  <option value="date_asc">Oldest first</option>
                  <option value="amount_desc">Amount: high to low</option>
                  <option value="amount_asc">Amount: low to high</option>
                  <option value="title_asc">Title</option>
                </SelectField>
                <Field label="From date" name="finance-list-from" onChange={(event) => setListFrom(event.target.value)} type="date" value={listFrom} />
                <Field label="To date" name="finance-list-to" onChange={(event) => setListTo(event.target.value)} type="date" value={listTo} />
              </Card>
              {listFrom && listTo && listFrom > listTo && <p className="people-form__alert" role="alert">The start date must be on or before the end date.</p>}
              <Card className="my-finances__entry-card">
                <header className="my-finances__section-heading"><div><h2>{tab === 'income' ? 'Income history' : 'Expense history'}</h2><p>{listEntries.length} matching record{listEntries.length === 1 ? '' : 's'}</p></div></header>
                <EntryList
                  entries={listFrom && listTo && listFrom > listTo ? [] : listEntries}
                  empty={`No ${tab} records match these filters.`}
                  onDelete={(entry) => setDeleteTarget({ table: 'personal_finance_entries', id: entry.id, label: entry.title })}
                  onEdit={(entry) => startEntry(entry.entry_type, entry)}
                  readOnly={!canWrite}
                />
              </Card>
              <Card className="my-finances__entry-card">
                <header className="my-finances__section-heading"><div><h2>Recurring schedules</h2><p>Generated entries are protected against duplicate occurrences.</p></div></header>
                {recurringRules.length ? (
                  <div className="my-finances__rule-list">
                    {recurringRules.map((rule) => (
                      <div className="my-finances__rule" key={rule.id}>
                        <span className="my-finances__rule-icon"><CalendarDays size={17} /></span>
                        <span className="my-finances__rule-info"><strong>{rule.title}</strong><small>{rule.frequency} · {rule.category} · Next {formatDate(rule.next_occurrence)}</small></span>
                        <strong>{formatCurrency(rule.amount)}</strong>
                        <span className={`my-finances__rule-status${rule.is_active ? '' : ' my-finances__rule-status--inactive'}`}>{rule.is_active ? 'Active' : 'Ended'}</span>
                        <div className="my-finances__row-actions">
                          <button aria-label={`Edit ${rule.title} schedule`} disabled={!canWrite} onClick={() => startEntry(rule.entry_type, undefined, rule)} type="button"><Pencil size={15} /></button>
                          <button aria-label={`Delete ${rule.title} schedule`} disabled={!canWrite} onClick={() => setDeleteTarget({ table: 'personal_finance_recurring_rules', id: rule.id, label: `${rule.title} schedule` })} type="button"><Trash2 size={15} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : <p className="my-finances__empty">No recurring schedules yet.</p>}
              </Card>
            </section>
          )}

          {tab === 'budgets' && (
            <section aria-labelledby="finance-tab-budgets" className="my-finances__panel" role="tabpanel">
              <Card className="my-finances__budget-toolbar">
                <Field label="Budget month" name="finance-budget-month" onChange={(event) => setBudgetMonth(event.target.value)} type="month" value={budgetMonth} />
                <Button disabled={!canWrite} onClick={() => setBudgetDraft({ id: crypto.randomUUID(), category: '', amount: '', month: budgetMonth })}><Plus size={16} /> Add budget</Button>
              </Card>
              <div className="my-finances__budget-list">
                {finance.budgets.filter((budget) => budget.month_start.slice(0, 7) === budgetMonth).map((budget) => {
                  const spent = sumMoney(finance.entries
                    .filter((entry) => entry.entry_type === 'expense' && entry.category === budget.category && entry.entry_date >= budget.month_start && entry.entry_date < monthOffset(budget.month_start, 1)))
                  const percent = Math.round(spent * 100) / Math.round(budget.amount * 100) * 100
                  const displayedPercent = Math.floor(percent)
                  const remaining = subtractMoney(budget.amount, spent)
                  const tone = percent >= 100 ? 'over' : percent >= 80 ? 'warning' : 'safe'
                  return (
                    <Card className="my-finances__budget-card" key={budget.id}>
                      <div className="my-finances__budget-top"><span><strong>{budget.category}</strong><small>{displayedPercent}% used</small></span><strong>{formatCurrency(budget.amount)}</strong></div>
                      <div aria-label={`${displayedPercent} percent used`} className={`my-finances__progress my-finances__progress--${tone}`} role="progressbar" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, displayedPercent)}><span style={{ width: `${Math.min(100, percent)}%` }} /></div>
                      <div className="my-finances__budget-bottom"><span>Spent {formatCurrency(spent)}</span><strong className={percent >= 100 ? 'pending' : ''}>Remaining {formatCurrency(remaining)}</strong></div>
                      {percent >= 100 ? <p className="my-finances__budget-alert my-finances__budget-alert--over">Budget exceeded. New expenses can still be recorded.</p> : percent >= 80 ? <p className="my-finances__budget-alert">You’ve used at least 80% of this budget.</p> : null}
                      <div className="my-finances__card-actions">
                        <Button disabled={!canWrite} onClick={() => setBudgetDraft({ id: budget.id, category: budget.category, amount: String(budget.amount), month: budget.month_start.slice(0, 7) })} size="sm" variant="ghost"><Pencil size={14} /> Edit</Button>
                        <Button disabled={!canWrite} onClick={() => setDeleteTarget({ table: 'personal_finance_budgets', id: budget.id, label: `${budget.category} budget` })} size="sm" variant="ghost"><Trash2 size={14} /> Delete</Button>
                      </div>
                    </Card>
                  )
                })}
                {!finance.budgets.some((budget) => budget.month_start.slice(0, 7) === budgetMonth) && (
                  <Card className="my-finances__state"><h2>No budgets for this month</h2><p>Create a category budget to track spending without blocking transactions.</p></Card>
                )}
              </div>
            </section>
          )}

          {tab === 'goals' && (
            <section aria-labelledby="finance-tab-goals" className="my-finances__panel" role="tabpanel">
              <div className="my-finances__section-toolbar"><p>Track savings progress separately. Contributions are not recorded as expenses.</p><Button disabled={!canWrite} onClick={() => setGoalDraft({ id: crypto.randomUUID(), name: '', target: '', targetDate: '' })}><Plus size={16} /> Add savings goal</Button></div>
              {finance.goals.length ? (
                <div className="my-finances__goal-grid">
                  {finance.goals.map((goal) => {
                    const contributions = finance.contributions.filter((item) => item.goal_id === goal.id)
                    const saved = sumMoney(contributions)
                    const progress = saved / goal.target_amount * 100
                    return (
                      <Card className="my-finances__goal-card" key={goal.id}>
                        <div className="my-finances__goal-heading"><span className="my-finances__goal-icon"><Target size={18} /></span><span><h2>{goal.name}</h2><small>Target {formatDate(goal.target_date)}</small></span><strong>{formatCurrency(goal.target_amount)}</strong></div>
                        <div aria-label={`${Math.round(progress)} percent saved`} className="my-finances__progress my-finances__progress--goal" role="progressbar" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, Math.round(progress))}><span style={{ width: `${Math.min(100, progress)}%` }} /></div>
                        <div className="my-finances__budget-bottom"><span>{formatCurrency(saved)} saved</span><strong>{Math.min(100, Math.round(progress))}%</strong></div>
                        <div className="my-finances__card-actions">
                          <Button disabled={!canWrite} onClick={() => setContributionDraft({ id: crypto.randomUUID(), goalId: goal.id, amount: '', date: today, notes: '' })} size="sm"><Plus size={14} /> Add contribution</Button>
                          <Button disabled={!canWrite} onClick={() => setGoalDraft({ id: goal.id, name: goal.name, target: String(goal.target_amount), targetDate: goal.target_date ?? '' })} size="sm" variant="ghost"><Pencil size={14} /> Edit</Button>
                          <Button disabled={!canWrite} onClick={() => setDeleteTarget({ table: 'savings_goals', id: goal.id, label: goal.name })} size="sm" variant="ghost"><Trash2 size={14} /></Button>
                        </div>
                        {contributions.length > 0 && (
                          <div className="my-finances__contributions">
                            <strong>Recent contributions</strong>
                            {contributions.sort((a, b) => b.contribution_date.localeCompare(a.contribution_date)).slice(0, 3).map((contribution) => (
                              <div className="my-finances__contribution-row" key={contribution.id}>
                                <span>{formatDate(contribution.contribution_date)}{contribution.notes ? ` · ${contribution.notes}` : ''}</span>
                                <strong>{formatCurrency(contribution.amount)}</strong>
                                <button aria-label={`Delete contribution of ${formatCurrency(contribution.amount)}`} disabled={!canWrite} onClick={() => setDeleteTarget({ table: 'savings_goal_contributions', id: contribution.id, label: 'savings contribution' })} type="button"><Trash2 size={14} /></button>
                              </div>
                            ))}
                          </div>
                        )}
                      </Card>
                    )
                  })}
                </div>
              ) : (
                <Card className="my-finances__state"><span className="my-finances__empty-icon"><Target size={22} /></span><h2>Start with a savings goal</h2><p>Set a target and record contributions as you save. Contributions stay separate from expenses.</p></Card>
              )}
            </section>
          )}

          {tab === 'reports' && (
            <section aria-labelledby="finance-tab-reports" className="my-finances__panel" role="tabpanel">
              <Card className="my-finances__report-toolbar">
                <Field label="From date" name="finance-report-from" onChange={(event) => setReportFrom(event.target.value)} type="date" value={reportFrom} />
                <Field label="To date" name="finance-report-to" onChange={(event) => setReportTo(event.target.value)} type="date" value={reportTo} />
                <SelectField label="Category" name="finance-report-category" onChange={setReportCategory} value={reportCategory}>
                  <option value="">All categories</option>
                  {reportCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                </SelectField>
                <div className="my-finances__export-actions">
                  <Button disabled={Boolean(reportFrom && reportTo && reportFrom > reportTo) || reportEntries.length === 0} onClick={exportPdf} size="sm" variant="secondary"><FileText size={15} /> Download PDF</Button>
                  <Button disabled={Boolean(reportFrom && reportTo && reportFrom > reportTo) || reportEntries.length === 0} onClick={exportSpreadsheet} size="sm" variant="secondary"><FileSpreadsheet size={15} /> Excel-compatible CSV</Button>
                </div>
              </Card>
              {reportFrom && reportTo && reportFrom > reportTo && <p className="people-form__alert" role="alert">The start date must be on or before the end date.</p>}
              <section aria-label="Report totals" className="my-finances__summary-grid my-finances__summary-grid--reports">
                <SummaryCard label="Income" tone="positive" value={formatCurrency(reportIncome)} />
                <SummaryCard label="Expenses" tone="pending" value={formatCurrency(reportExpenses)} />
                <SummaryCard label="Net savings" tone={reportIncome >= reportExpenses ? 'positive' : 'pending'} value={formatCurrency(subtractMoney(reportIncome, reportExpenses))} />
              </section>
              <Card className="my-finances__entry-card">
                <header className="my-finances__section-heading"><div><h2>Month-over-month comparison</h2><p>Current calendar month compared with the previous month.</p></div></header>
                <div className="my-finances__month-comparison">
                  <div><span>Income</span><strong className="positive">{formatCurrency(currentMonthIncome)}</strong><small>Previous: {formatCurrency(previousMonthIncome)}</small></div>
                  <div><span>Expenses</span><strong className="pending">{formatCurrency(currentMonthExpense)}</strong><small>Previous: {formatCurrency(previousMonthExpense)}</small></div>
                  <div><span>Net savings</span><strong className={currentMonthIncome >= currentMonthExpense ? 'positive' : 'pending'}>{formatCurrency(subtractMoney(currentMonthIncome, currentMonthExpense))}</strong><small>Previous: {formatCurrency(subtractMoney(previousMonthIncome, previousMonthExpense))}</small></div>
                </div>
              </Card>
              <Card className="my-finances__entry-card">
                <header className="my-finances__section-heading"><div><h2>Spending by category</h2><p>Filtered report period and category.</p></div></header>
                {reportSpendingByCategory.length ? (
                  <ul className="my-finances__report-categories">
                    {reportSpendingByCategory.map((row) => (
                      <li key={row.category}><span>{row.category}</span><strong>{formatCurrency(row.amount)}</strong></li>
                    ))}
                  </ul>
                ) : <p className="my-finances__empty">No expenses in this report period.</p>}
              </Card>
              <Card className="my-finances__entry-card">
                <header className="my-finances__section-heading"><div><h2>Report transactions</h2><p>Income and expenses only · {reportEntries.length} records</p></div></header>
                <EntryList
                  entries={reportFrom > reportTo ? [] : reportEntries}
                  empty="No records in this reporting period."
                  onDelete={(entry) => setDeleteTarget({ table: 'personal_finance_entries', id: entry.id, label: entry.title })}
                  onEdit={(entry) => startEntry(entry.entry_type, entry)}
                  readOnly={!canWrite}
                />
              </Card>
            </section>
          )}
        </>
      )}

      {entryDraft && canEdit && (
        <Modal
          description={editingRule ? 'Edit the schedule; future occurrences will use the updated details.' : 'Income and expenses remain independent of lending records.'}
          onClose={closeEntry}
          title={`${editingEntry || editingRule ? 'Edit' : 'Add'} ${entryType === 'income' ? 'income' : 'expense'}`}
        >
          <form className="transaction-form my-finances__form" onSubmit={submitEntry}>
            <Field autoFocus label="Title" maxLength={160} name="finance-entry-title" onChange={(event) => setEntryDraft({ ...entryDraft, title: event.target.value })} required value={entryDraft.title} />
            {entryType === 'income' && <Field label="Income source" maxLength={120} name="finance-entry-source" onChange={(event) => setEntryDraft({ ...entryDraft, source: event.target.value })} placeholder="e.g. Employer or client" required value={entryDraft.source} />}
            <Field label="Amount (NPR)" min="0.01" name="finance-entry-amount" onChange={(event) => setEntryDraft({ ...entryDraft, amount: event.target.value })} required step="0.01" type="number" value={entryDraft.amount} />
            <label className="field" htmlFor="finance-entry-category">
              <span className="field__label">Category</span>
              <input className="field__input" list="finance-category-options" maxLength={100} name="finance-entry-category" onChange={(event) => setEntryDraft({ ...entryDraft, category: event.target.value })} required value={entryDraft.category} />
              <datalist id="finance-category-options">{[...(entryType === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES), ...categoryChoices].map((category, index) => <option key={`${category}-${index}`} value={category} />)}</datalist>
              <span className="field__hint">Choose a suggested category or enter your own.</span>
            </label>
            <Field label="Date" name="finance-entry-date" onChange={(event) => setEntryDraft({ ...entryDraft, entry_date: event.target.value })} required type="date" value={entryDraft.entry_date} />
            <SelectField label="Payment method" name="finance-entry-method" onChange={(payment_method) => setEntryDraft({ ...entryDraft, payment_method })} value={entryDraft.payment_method}>
              {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
            </SelectField>
            <SelectField label="Frequency" name="finance-entry-frequency" onChange={(frequency) => setEntryDraft({ ...entryDraft, frequency: frequency as EntryDraft['frequency'] })} value={entryDraft.frequency}>
              <option disabled={Boolean(editingRule)} value="">One-time</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
            </SelectField>
            {entryDraft.frequency && <Field label="Repeat until (optional)" min={entryDraft.entry_date} name="finance-entry-ends" onChange={(event) => setEntryDraft({ ...entryDraft, ends_on: event.target.value })} type="date" value={entryDraft.ends_on} />}
            <label className="field" htmlFor="finance-entry-description"><span className="field__label">Description or notes</span><textarea className="field__input field__textarea" id="finance-entry-description" maxLength={2000} onChange={(event) => setEntryDraft({ ...entryDraft, description: event.target.value })} value={entryDraft.description} /></label>
            {actionError && <p className="people-form__alert" role="alert">{actionError}</p>}
            <div className="modal__actions"><Button disabled={busy} onClick={closeEntry} type="button" variant="secondary">Cancel</Button><Button disabled={!canWrite} type="submit">{busy ? 'Saving…' : 'Save'}</Button></div>
          </form>
        </Modal>
      )}

      {budgetDraft && canEdit && (
        <Modal onClose={() => setBudgetDraft(null)} title="Monthly category budget">
          <form className="transaction-form my-finances__form" onSubmit={submitBudget}>
            <label className="field" htmlFor="finance-budget-category"><span className="field__label">Category</span><input className="field__input" list="finance-budget-categories" maxLength={100} onChange={(event) => setBudgetDraft({ ...budgetDraft, category: event.target.value })} required value={budgetDraft.category} /><datalist id="finance-budget-categories">{EXPENSE_CATEGORIES.map((category) => <option key={category} value={category} />)}{categoryChoices.map((category) => <option key={`custom-${category}`} value={category} />)}</datalist></label>
            <Field label="Budget month" name="finance-budget-period" onChange={(event) => setBudgetDraft({ ...budgetDraft, month: event.target.value })} required type="month" value={budgetDraft.month} />
            <Field label="Amount (NPR)" min="0.01" name="finance-budget-amount" onChange={(event) => setBudgetDraft({ ...budgetDraft, amount: event.target.value })} required step="0.01" type="number" value={budgetDraft.amount} />
            {actionError && <p className="people-form__alert" role="alert">{actionError}</p>}
            <div className="modal__actions"><Button disabled={busy} onClick={() => setBudgetDraft(null)} type="button" variant="secondary">Cancel</Button><Button disabled={!canWrite} type="submit">{busy ? 'Saving…' : 'Save budget'}</Button></div>
          </form>
        </Modal>
      )}

      {goalDraft && canEdit && (
        <Modal onClose={() => setGoalDraft(null)} title={finance.goals.some((goal) => goal.id === goalDraft.id) ? 'Edit savings goal' : 'Create savings goal'}>
          <form className="transaction-form my-finances__form" onSubmit={submitGoal}>
            <Field label="Goal name" maxLength={160} name="finance-goal-name" onChange={(event) => setGoalDraft({ ...goalDraft, name: event.target.value })} required value={goalDraft.name} />
            <Field label="Target amount (NPR)" min="0.01" name="finance-goal-target" onChange={(event) => setGoalDraft({ ...goalDraft, target: event.target.value })} required step="0.01" type="number" value={goalDraft.target} />
            <Field label="Target date (optional)" name="finance-goal-date" onChange={(event) => setGoalDraft({ ...goalDraft, targetDate: event.target.value })} type="date" value={goalDraft.targetDate} />
            {actionError && <p className="people-form__alert" role="alert">{actionError}</p>}
            <div className="modal__actions"><Button disabled={busy} onClick={() => setGoalDraft(null)} type="button" variant="secondary">Cancel</Button><Button disabled={!canWrite} type="submit">{busy ? 'Saving…' : 'Save goal'}</Button></div>
          </form>
        </Modal>
      )}

      {contributionDraft && canEdit && (
        <Modal onClose={() => setContributionDraft(null)} title="Record savings contribution" description="This is a savings transfer, not an expense.">
          <form className="transaction-form my-finances__form" onSubmit={submitContribution}>
            <Field label="Amount (NPR)" min="0.01" name="finance-contribution-amount" onChange={(event) => setContributionDraft({ ...contributionDraft, amount: event.target.value })} required step="0.01" type="number" value={contributionDraft.amount} />
            <Field label="Contribution date" name="finance-contribution-date" onChange={(event) => setContributionDraft({ ...contributionDraft, date: event.target.value })} required type="date" value={contributionDraft.date} />
            <Field label="Notes (optional)" maxLength={1000} name="finance-contribution-notes" onChange={(event) => setContributionDraft({ ...contributionDraft, notes: event.target.value })} value={contributionDraft.notes} />
            {actionError && <p className="people-form__alert" role="alert">{actionError}</p>}
            <div className="modal__actions"><Button disabled={busy} onClick={() => setContributionDraft(null)} type="button" variant="secondary">Cancel</Button><Button disabled={!canWrite} type="submit">{busy ? 'Saving…' : 'Record contribution'}</Button></div>
          </form>
        </Modal>
      )}

      {deleteTarget && canEdit && (
        <Modal onClose={() => setDeleteTarget(null)} title="Delete this record?">
          <div className="financial-delete">
            <p>This will permanently remove <strong>{deleteTarget.label}</strong> from your personal finance records. This will not change your lending or borrowing history.</p>
            {actionError && <p className="people-form__alert" role="alert">{actionError}</p>}
            <div className="modal__actions"><Button disabled={busy} onClick={() => setDeleteTarget(null)} variant="secondary">Keep record</Button><Button disabled={!canWrite} onClick={confirmDelete}>{busy ? 'Deleting…' : 'Delete'}</Button></div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function groupExpenses(entries: PersonalFinanceEntry[]) {
  const grouped = new Map<string, number>()
  for (const entry of entries) grouped.set(entry.category, (grouped.get(entry.category) ?? 0) + Math.round(entry.amount * 100))
  return [...grouped.entries()]
    .map(([category, amount]) => ({ category, amount: amount / 100 }))
    .sort((a, b) => b.amount - a.amount)
}

function EntryList({
  entries,
  empty,
  onEdit,
  onDelete,
  readOnly,
}: {
  entries: PersonalFinanceEntry[]
  empty: string
  onEdit: (entry: PersonalFinanceEntry) => void
  onDelete: (entry: PersonalFinanceEntry) => void
  readOnly: boolean
}) {
  if (!entries.length) return <p className="my-finances__empty">{empty}</p>
  return (
    <div className="my-finances__entry-list">
      {entries.map((entry) => (
        <article className="my-finances__entry-row" key={entry.id}>
          <span className={`my-finances__entry-icon my-finances__entry-icon--${entry.entry_type}`}>
            {entry.entry_type === 'income' ? <ArrowDownRight size={17} /> : <ArrowUpRight size={17} />}
          </span>
          <div className="my-finances__entry-description" title={`${entry.title} · ${entry.category}${entry.source ? ` · ${entry.source}` : ''}${entry.description ? ` · ${entry.description}` : ''}`}>
            <strong>{entry.title}</strong>
            <span>{entry.category}{entry.source ? ` · ${entry.source}` : ''}{entry.description ? ` · ${entry.description}` : ''}</span>
          </div>
          <span className="my-finances__entry-date">{formatDate(entry.entry_date)}</span>
          <strong className={entry.entry_type === 'income' ? 'positive' : 'pending'}>{entry.entry_type === 'income' ? '+' : '−'}{formatCurrency(entry.amount)}</strong>
          <span className="my-finances__entry-method">{entry.payment_method}</span>
          {!readOnly && (
            <div className="my-finances__row-actions">
              <button aria-label={`Edit ${entry.title}`} onClick={() => onEdit(entry)} type="button"><Pencil size={15} /></button>
              <button aria-label={`Delete ${entry.title}`} onClick={() => onDelete(entry)} type="button"><Trash2 size={15} /></button>
            </div>
          )}
        </article>
      ))}
    </div>
  )
}
