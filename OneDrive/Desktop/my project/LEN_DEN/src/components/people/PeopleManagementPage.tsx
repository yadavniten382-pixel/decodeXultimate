import { useState } from 'react'
import { Eye, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { usePeople } from '../../hooks/usePeople'
import { deletePerson, savePerson } from '../../services/people.service'
import { formatCurrency } from '../../lib/formatCurrency'
import type { PeopleActivityFilter, PeopleSort, PersonInput, PersonSummary } from '../../types/people.types'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Modal } from '../ui/Modal'
import { PersonFormModal } from './PersonFormModal'

function formatDate(value: string | null) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${value}T00:00:00`))
}

export function PeopleManagementPage() {
  const { user } = useAuth()
  const [search, setSearch] = useState('')
  const [activity, setActivity] = useState<PeopleActivityFilter>('all')
  const [sort, setSort] = useState<PeopleSort>('alphabetical')
  const [page, setPage] = useState(1)
  const [formPerson, setFormPerson] = useState<PersonSummary | null | undefined>(undefined)
  const [removePerson, setRemovePerson] = useState<PersonSummary | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [notice, setNotice] = useState('')
  const result = usePeople(search, activity, sort, page)
  const totalPages = Math.max(1, Math.ceil(result.totalCount / result.pageSize))

  async function save(input: PersonInput) {
    if (!user) throw new Error('Sign in to manage people.')
    await savePerson(input, user.id, formPerson?.id)
    setFormPerson(undefined)
    setNotice(formPerson ? 'Person details updated.' : 'Person added.')
    if (!formPerson) setPage(1)
    result.refresh()
  }

  async function confirmDelete() {
    if (!removePerson || !user || deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deletePerson(removePerson.id, user.id)
      setNotice(`${removePerson.full_name} was deleted.`)
      setRemovePerson(null)
      if (page > 1 && result.people.length === 1) setPage(page - 1)
      result.refresh()
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete this person.')
    } finally {
      setDeleting(false)
    }
  }

  function changeSearch(value: string) {
    setSearch(value)
    setPage(1)
    setNotice('')
  }

  return (
    <div className="page-stack">
      <div className="page-heading people-heading">
        <div>
          <div className="eyebrow">YOUR CIRCLE</div>
          <h1>People</h1>
          <p className="page-heading__description">Manage each person’s profile and see their account activity in one place.</p>
        </div>
        <Button onClick={() => setFormPerson(null)}><Plus size={17} /> Add person</Button>
      </div>

      {notice && <p className="people-notice" role="status">{notice}</p>}

      <Card className="people-toolbar">
        <label className="people-search" htmlFor="people-search">
          <Search aria-hidden="true" size={17} />
          <input autoComplete="off" id="people-search" onChange={(event) => changeSearch(event.target.value)} placeholder="Search name or phone" type="search" value={search} />
          {search && <button aria-label="Clear search" className="icon-button" onClick={() => changeSearch('')} type="button"><X size={16} /></button>}
        </label>
        <label className="people-filter">
          <span>Activity</span>
          <select onChange={(event) => { setActivity(event.target.value as PeopleActivityFilter); setPage(1) }} value={activity}>
            <option value="all">All people</option>
            <option value="lent">Money lent</option>
            <option value="borrowed">Money borrowed</option>
          </select>
        </label>
        <label className="people-filter">
          <span>Sort by</span>
          <select onChange={(event) => setSort(event.target.value as PeopleSort)} value={sort}>
            <option value="alphabetical">Name A–Z</option>
            <option value="outstanding">Outstanding balance</option>
          </select>
        </label>
      </Card>

      {result.error ? (
        <Card className="people-state people-state--error">
          <h2>People couldn’t be loaded</h2>
          <p role="alert">{result.error}</p>
          <Button onClick={result.refresh} variant="secondary">Try again</Button>
        </Card>
      ) : result.loading ? (
        <Card aria-live="polite" className="people-state"><span className="spinner" /><p>Loading your people…</p></Card>
      ) : result.totalCount === 0 ? (
        <Card className="people-state">
          <span className="people-state__icon"><Search size={20} /></span>
          <h2>{search || activity !== 'all' ? 'No people match these filters' : 'Your people list is empty'}</h2>
          <p>{search || activity !== 'all' ? 'Try another name, phone number, or activity filter.' : 'Add a person to keep their profile and activity together.'}</p>
          {search || activity !== 'all'
            ? <Button onClick={() => { changeSearch(''); setActivity('all') }} variant="secondary">Clear filters</Button>
            : <Button onClick={() => setFormPerson(null)}><Plus size={16} /> Add your first person</Button>}
        </Card>
      ) : (
        <Card className="people-table-card">
          <div className="people-table-scroll">
            <table className="people-table">
              <thead>
                <tr><th>Person</th><th>Phone</th><th>Total lent</th><th>Total borrowed</th><th>Receivable</th><th>Payable</th><th>Last transaction</th><th><span className="visually-hidden">Actions</span></th></tr>
              </thead>
              <tbody>
                {result.people.map((person) => (
                  <tr key={person.id}>
                    <td><Link className="people-name-link" to={`/people/${person.id}`}>{person.full_name}</Link></td>
                    <td>{person.phone || '—'}</td>
                    <td>{formatCurrency(person.total_lent)}</td>
                    <td>{formatCurrency(person.total_borrowed)}</td>
                    <td className={person.remaining_receivable > 0 ? 'positive' : ''}>{formatCurrency(person.remaining_receivable)}</td>
                    <td className={person.remaining_payable > 0 ? 'pending' : ''}>{formatCurrency(person.remaining_payable)}</td>
                    <td>{formatDate(person.last_transaction_date)}</td>
                    <td><PersonActions person={person} onEdit={() => setFormPerson(person)} onDelete={() => { setRemovePerson(person); setDeleteError('') }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="people-mobile-list">
            {result.people.map((person) => (
              <article className="people-mobile-card" key={person.id}>
                <div className="people-mobile-card__heading">
                  <div><Link className="people-name-link" to={`/people/${person.id}`}>{person.full_name}</Link><span>{person.phone || 'No phone number'}</span></div>
                  <PersonActions person={person} onEdit={() => setFormPerson(person)} onDelete={() => { setRemovePerson(person); setDeleteError('') }} />
                </div>
                <div className="people-mobile-card__totals">
                  <span>Total lent<strong>{formatCurrency(person.total_lent)}</strong></span>
                  <span>Total borrowed<strong>{formatCurrency(person.total_borrowed)}</strong></span>
                  <span>Receivable<strong className={person.remaining_receivable > 0 ? 'positive' : ''}>{formatCurrency(person.remaining_receivable)}</strong></span>
                  <span>Payable<strong className={person.remaining_payable > 0 ? 'pending' : ''}>{formatCurrency(person.remaining_payable)}</strong></span>
                </div>
                <p className="people-mobile-card__date">Last transaction: {formatDate(person.last_transaction_date)}</p>
              </article>
            ))}
          </div>
          <footer className="people-pagination">
            <span>{result.totalCount} {result.totalCount === 1 ? 'person' : 'people'}</span>
            <div>
              <Button disabled={page <= 1} onClick={() => setPage((current) => current - 1)} size="sm" variant="secondary">Previous</Button>
              <span>Page {page} of {totalPages}</span>
              <Button disabled={page >= totalPages} onClick={() => setPage((current) => current + 1)} size="sm" variant="secondary">Next</Button>
            </div>
          </footer>
        </Card>
      )}

      {formPerson !== undefined && <PersonFormModal onClose={() => setFormPerson(undefined)} onSave={save} person={formPerson ?? undefined} />}
      {removePerson && (
        <Modal description="If this person has financial transactions, deletion will be blocked and their records kept." onClose={() => deleting ? undefined : setRemovePerson(null)} title="Delete this person?">
          <div className="people-delete">
            <p>Delete <strong>{removePerson.full_name}</strong> from your people list? This can’t be undone for profiles without financial history.</p>
            {deleteError && <p className="people-form__alert" role="alert">{deleteError}</p>}
            <div className="modal__actions">
              <Button disabled={deleting} onClick={() => setRemovePerson(null)} type="button" variant="secondary">Cancel</Button>
              <Button className="button--danger" disabled={deleting} onClick={confirmDelete} type="button">{deleting ? 'Checking…' : 'Delete person'}</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function PersonActions({ person, onEdit, onDelete }: { person: PersonSummary; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="people-actions">
      <Link aria-label={`View ${person.full_name}`} className="icon-button" title="View profile" to={`/people/${person.id}`}><Eye size={16} /></Link>
      <button aria-label={`Edit ${person.full_name}`} className="icon-button" onClick={onEdit} title="Edit person" type="button"><Pencil size={15} /></button>
      <button aria-label={`Delete ${person.full_name}`} className="icon-button people-actions__delete" onClick={onDelete} title="Delete person" type="button"><Trash2 size={15} /></button>
    </div>
  )
}
