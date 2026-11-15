import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './useAuth'
import {
  getFinancialDashboardSummary,
  getTransactionSummary,
  listFinancialPeople,
  listManagedTransactions,
} from '../services/financial.service'
import type {
  FinancialPerson,
  ManagedTransaction,
  TransactionFilters,
  TransactionSummary,
} from '../types/financial.types'
import type { TransactionType } from '../types/database.types'

const EMPTY_SUMMARY: TransactionSummary = {
  totalAmount: 0,
  totalRepaid: 0,
  totalOutstanding: 0,
  transactionCount: 0,
  overdueCount: 0,
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

export function useFinancialManagement(
  type: TransactionType | null,
  filters: TransactionFilters,
  page: number,
) {
  const { user } = useAuth()
  const [data, setData] = useState<{
    userId: string | null
    transactions: ManagedTransaction[]
    totalCount: number
    summary: TransactionSummary | null
    people: FinancialPerson[]
  }>({ userId: null, transactions: [], totalCount: 0, summary: null, people: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshId, setRefreshId] = useState(0)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      if (!user) {
        setData({ userId: null, transactions: [], totalCount: 0, summary: null, people: [] })
        setError('Sign in to view your financial records.')
        setLoading(false)
        return
      }

      setLoading(true)
      setError(null)
      Promise.all([
        listManagedTransactions(user.id, type, filters, page),
        type ? getTransactionSummary(user.id, type) : Promise.resolve(EMPTY_SUMMARY),
        listFinancialPeople(user.id),
      ])
        .then(([result, summary, people]) => {
          if (!active) return
          setData({
            userId: user.id,
            transactions: result.rows,
            totalCount: result.totalCount,
            summary: type ? summary : null,
            people,
          })
        })
        .catch((loadError: unknown) => {
          if (!active) return
          setData({ userId: user.id, transactions: [], totalCount: 0, summary: null, people: [] })
          setError(getErrorMessage(loadError, 'Could not load your financial records. Please try again.'))
        })
        .finally(() => { if (active) setLoading(false) })
    }, filters.search ? 250 : 0)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [user?.id, type, filters, page, refreshId])

  const refresh = useCallback(() => setRefreshId((id) => id + 1), [])
  const ownsData = data.userId === user?.id

  return {
    transactions: ownsData ? data.transactions : [],
    totalCount: ownsData ? data.totalCount : 0,
    summary: ownsData ? data.summary : null,
    people: ownsData ? data.people : [],
    loading,
    error,
    refresh,
    pageSize: 25,
  }
}

export function useFinancialDashboard() {
  const { user } = useAuth()
  const [data, setData] = useState<{
    userId: string | null
    lent: TransactionSummary | null
    borrowed: TransactionSummary | null
  }>({ userId: null, lent: null, borrowed: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshId, setRefreshId] = useState(0)

  useEffect(() => {
    let active = true
    if (!user) {
      setData({ userId: null, lent: null, borrowed: null })
      setError('Sign in to view your financial summary.')
      setLoading(false)
      return () => { active = false }
    }

    setLoading(true)
    setError(null)
    getFinancialDashboardSummary(user.id)
      .then(({ lent, borrowed }) => {
        if (active) setData({ userId: user.id, lent, borrowed })
      })
      .catch((loadError: unknown) => {
        if (active) {
          setData({ userId: user.id, lent: null, borrowed: null })
          setError(getErrorMessage(loadError, 'Could not load your financial summary.'))
        }
      })
      .finally(() => { if (active) setLoading(false) })

    return () => { active = false }
  }, [user?.id, refreshId])

  const refresh = useCallback(() => setRefreshId((id) => id + 1), [])
  const ownsData = data.userId === user?.id
  return {
    lent: ownsData ? data.lent : null,
    borrowed: ownsData ? data.borrowed : null,
    loading,
    error,
    refresh,
  }
}
