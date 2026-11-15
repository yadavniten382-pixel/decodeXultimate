export type DemoTransaction = {
  id: string
  person: string
  initials: string
  detail: string
  date: string
  amount: number
  direction: 'lent' | 'borrowed'
  status: 'Settled' | 'Pending' | 'Due soon' | 'Overdue'
}

export const demoTransactions: DemoTransaction[] = [
  { id: 'txn-1', person: 'Niten Yadav', initials: 'NY', detail: 'Weekend trip', date: 'Today', amount: 240, direction: 'lent', status: 'Pending' },
  { id: 'txn-2', person: 'Niten Yadav', initials: 'NY', detail: 'Dinner split', date: 'Yesterday', amount: 68, direction: 'borrowed', status: 'Settled' },
  { id: 'txn-3', person: 'Niten Yadav', initials: 'NY', detail: 'Rent share', date: 'Oct 24', amount: 850, direction: 'lent', status: 'Due soon' },
  { id: 'txn-4', person: 'Niten Yadav', initials: 'NY', detail: 'Concert tickets', date: 'Oct 22', amount: 126, direction: 'borrowed', status: 'Pending' },
]

export const demoPeople = [
  { name: 'Niten Yadav', initials: 'NY', note: '2 open transactions · Weekend trip', amount: 560, direction: 'lent' as const },
  { name: 'Niten Yadav', initials: 'NY', note: '1 open transaction · Rent share', amount: 850, direction: 'lent' as const },
  { name: 'Niten Yadav', initials: 'NY', note: '1 open transaction · Dinner split', amount: 320, direction: 'borrowed' as const },
  { name: 'Niten Yadav', initials: 'NY', note: '1 open transaction · Concert tickets', amount: 930, direction: 'borrowed' as const },
]
