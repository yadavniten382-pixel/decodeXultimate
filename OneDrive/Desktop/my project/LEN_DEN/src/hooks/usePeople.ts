import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './useAuth'
import { getPeopleDashboardSummary, getPerson, listPeople, listPersonPayments, listPersonTransactions } from '../services/people.service'
import type { PeopleActivityFilter, PeopleDashboardSummary, PeopleSort, PersonSummary } from '../types/people.types'

const PAGE_SIZE = 25

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

export function usePeople(search: string, activity: PeopleActivityFilter, sort: PeopleSort, page: number) {
  const { user } = useAuth()
  const [data, setData] = useState<{ userId: string | null; people: PersonSummary[]; totalCount: number }>({ userId: null, people: [], totalCount: 0 })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshId, setRefreshId] = useState(0)

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      if (!user) {
        setData({ userId: null, people: [], totalCount: 0 })
        setError('Sign in to view your people.')
        setLoading(false)
        return
      }

      setLoading(true)
      setError(null)
      listPeople(user.id, search, activity, sort, page, PAGE_SIZE)
        .then((result) => { if (active) setData({ ...result, userId: user.id }) })
        .catch((loadError: unknown) => {
          if (!active) return
          setData({ userId: user.id, people: [], totalCount: 0 })
          setError(getErrorMessage(loadError, 'Could not load your people. Please try again.'))
        })
        .finally(() => { if (active) setLoading(false) })
    }, search ? 250 : 0)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [user?.id, search, activity, sort, page, refreshId])

  const refresh = useCallback(() => setRefreshId((id) => id + 1), [])
  const visibleData = data.userId === user?.id ? data : { people: [], totalCount: 0 }
  return { ...visibleData, loading, error, refresh, pageSize: PAGE_SIZE }
}

export function usePeopleDashboard() {
  const { user } = useAuth()
  const [data, setData] = useState<{ userId: string | null; summary: PeopleDashboardSummary | null }>({ userId: null, summary: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshId, setRefreshId] = useState(0)

  useEffect(() => {
    let active = true
    if (!user) {
      setData({ userId: null, summary: null })
      setError('Sign in to view your people.')
      setLoading(false)
      return () => { active = false }
    }

    setLoading(true)
    setError(null)
    getPeopleDashboardSummary(user.id)
      .then((result) => { if (active) setData({ userId: user.id, summary: result }) })
      .catch((loadError: unknown) => {
        if (active) {
          setData({ userId: user.id, summary: null })
          setError(getErrorMessage(loadError, 'Could not load your people summary.'))
        }
      })
      .finally(() => { if (active) setLoading(false) })

    return () => { active = false }
  }, [user?.id, refreshId])

  const refresh = useCallback(() => setRefreshId((id) => id + 1), [])
  return { data: data.userId === user?.id ? data.summary : null, loading, error, refresh }
}

export function usePersonProfile(personId: string) {
  const { user } = useAuth()
  const [person, setPerson] = useState<PersonSummary | null>(null)
  const [transactions, setTransactions] = useState<Awaited<ReturnType<typeof listPersonTransactions>>>([])
  const [payments, setPayments] = useState<Awaited<ReturnType<typeof listPersonPayments>>>([])
  const [dataUserId, setDataUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshId, setRefreshId] = useState(0)

  useEffect(() => {
    let active = true
    if (!user || !personId) {
      setPerson(null)
      setError('This person could not be found in your account.')
      setLoading(false)
      return () => { active = false }
    }

    setLoading(true)
    setError(null)
    Promise.all([
      getPerson(personId, user.id),
      listPersonTransactions(personId, user.id),
      listPersonPayments(personId, user.id),
    ])
      .then(([nextPerson, nextTransactions, nextPayments]) => {
        if (!active) return
        setDataUserId(user.id)
        setPerson(nextPerson)
        setTransactions(nextTransactions)
        setPayments(nextPayments)
        if (!nextPerson) setError('This person could not be found in your account.')
      })
      .catch((loadError: unknown) => {
        if (active) {
          setDataUserId(user.id)
          setPerson(null)
          setTransactions([])
          setPayments([])
          setError(getErrorMessage(loadError, 'Could not load this person’s information.'))
        }
      })
      .finally(() => { if (active) setLoading(false) })

    return () => { active = false }
  }, [user?.id, personId, refreshId])

  const refresh = useCallback(() => setRefreshId((id) => id + 1), [])
  const ownsData = dataUserId === user?.id
  return {
    person: ownsData ? person : null,
    transactions: ownsData ? transactions : [],
    payments: ownsData ? payments : [],
    loading,
    error: ownsData ? error : null,
    refresh,
  }
}
