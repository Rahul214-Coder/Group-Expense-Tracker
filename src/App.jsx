import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Check, ChevronDown, CircleHelp, Copy, Plus, ReceiptText, RotateCcw, Trash2, Users, WalletCards, X } from 'lucide-react'

const CURRENCIES = { INR: { symbol: '₹', name: 'INR' }, USD: { symbol: '$', name: 'USD' }, EUR: { symbol: '€', name: 'EUR' }, GBP: { symbol: '£', name: 'GBP' } }
const initialState = () => {
  try { return JSON.parse(localStorage.getItem('settle-together-data')) || {} } catch { return {} }
}
const money = (cents, currency) => `${CURRENCIES[currency].symbol}${(Math.abs(cents) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('')
const colors = ['#e6eee2', '#f4e8dc', '#e8e6f2', '#f2e8e8', '#e4edf1', '#f1eddb']

function getBalances(people, expenses) {
  const balances = Object.fromEntries(people.map((person) => [person.id, 0]))
  expenses.forEach((expense) => {
    if (!balances.hasOwnProperty(expense.payerId) || !expense.participantIds.length) return
    balances[expense.payerId] += expense.amount
    const count = expense.participantIds.length
    const base = Math.floor(expense.amount / count)
    let extra = expense.amount - base * count
    expense.participantIds.forEach((id) => {
      if (balances.hasOwnProperty(id)) {
        balances[id] -= base + (extra > 0 ? 1 : 0)
        if (extra > 0) extra -= 1
      }
    })
  })
  return balances
}

function getOptimalSettlements(balances) {
  const debtors = Object.entries(balances).filter(([, amount]) => amount < 0).map(([id, amount]) => ({ id, amount: -amount }))
  const creditors = Object.entries(balances).filter(([, amount]) => amount > 0).map(([id, amount]) => ({ id, amount }))
  const nonZero = [...debtors, ...creditors]
  if (nonZero.length < 2) return []

  // Find the largest partition into zero-sum groups; each group needs at least n - 1 transfers.
  // With a handful of people this gives the true minimum, rather than an approximate greedy result.
  const size = nonZero.length
  if (size > 12) return greedyTransfers(debtors, creditors)
  const count = 1 << size
  const sums = new Float64Array(count)
  const best = new Int8Array(count)
  const choice = new Int32Array(count)
  for (let mask = 1; mask < count; mask += 1) {
    const bit = mask & -mask
    const index = 31 - Math.clz32(bit)
    sums[mask] = sums[mask ^ bit] + (nonZero[index].id === undefined ? 0 : (balances[nonZero[index].id] || 0))
    best[mask] = -1
  }
  const solve = (mask) => {
    if (!mask) return 0
    if (best[mask] >= 0) return best[mask]
    const first = mask & -mask
    let answer = -1
    for (let group = mask; group; group = (group - 1) & mask) {
      if (!(group & first) || sums[group] !== 0) continue
      const score = 1 + solve(mask ^ group)
      if (score > answer) { answer = score; choice[mask] = group }
    }
    best[mask] = Math.max(answer, 0)
    return best[mask]
  }
  let mask = count - 1
  solve(mask)
  const transfers = []
  while (mask) {
    const group = choice[mask]
    if (!group) break
    const groupDebtors = []
    const groupCreditors = []
    for (let i = 0; i < size; i += 1) {
      if (!(group & (1 << i))) continue
      const amount = balances[nonZero[i].id]
      if (amount < 0) groupDebtors.push({ id: nonZero[i].id, amount: -amount })
      else groupCreditors.push({ id: nonZero[i].id, amount })
    }
    transfers.push(...greedyTransfers(groupDebtors, groupCreditors))
    mask ^= group
  }
  return transfers
}

function greedyTransfers(debtors, creditors) {
  const owes = debtors.map((entry) => ({ ...entry }))
  const gets = creditors.map((entry) => ({ ...entry }))
  const transfers = []
  let d = 0; let c = 0
  while (d < owes.length && c < gets.length) {
    const amount = Math.min(owes[d].amount, gets[c].amount)
    if (amount > 0) transfers.push({ from: owes[d].id, to: gets[c].id, amount })
    owes[d].amount -= amount; gets[c].amount -= amount
    if (owes[d].amount === 0) d += 1
    if (gets[c].amount === 0) c += 1
  }
  return transfers
}

function App() {
  const stored = useMemo(initialState, [])
  const [people, setPeople] = useState(Array.isArray(stored.people) ? stored.people : [])
  const [expenses, setExpenses] = useState(Array.isArray(stored.expenses) ? stored.expenses : [])
  const [currency, setCurrency] = useState(CURRENCIES[stored.currency] ? stored.currency : 'INR')
  const [personInput, setPersonInput] = useState('')
  const [expenseTitle, setExpenseTitle] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [payerId, setPayerId] = useState('')
  const [splitIds, setSplitIds] = useState([])
  const [copied, setCopied] = useState(false)
  const [showReset, setShowReset] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    localStorage.setItem('settle-together-data', JSON.stringify({ people, expenses, currency }))
  }, [people, expenses, currency])

  const balances = useMemo(() => getBalances(people, expenses), [people, expenses])
  const settlements = useMemo(() => getOptimalSettlements(balances), [balances])
  const totalSpent = expenses.reduce((sum, expense) => sum + expense.amount, 0)
  const personById = (id) => people.find((person) => person.id === id)

  const addPerson = (event) => {
    event.preventDefault()
    const name = personInput.trim()
    if (!name) return
    if (people.some((person) => person.name.toLowerCase() === name.toLowerCase())) { setError('That person is already in the group.'); return }
    if (people.length >= 12) { setError('Groups can have up to 12 people.'); return }
    const person = { id: crypto.randomUUID(), name, color: colors[people.length % colors.length] }
    setPeople((current) => [...current, person])
    setPayerId((current) => current || person.id)
    setSplitIds((current) => [...current, person.id])
    setPersonInput(''); setError('')
  }

  const removePerson = (id) => {
    if (expenses.some((expense) => expense.payerId === id || expense.participantIds.includes(id))) return
    setPeople((current) => current.filter((person) => person.id !== id))
    setSplitIds((current) => current.filter((personId) => personId !== id))
    if (payerId === id) setPayerId(people.find((person) => person.id !== id)?.id || '')
  }

  const toggleSplit = (id) => setSplitIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])

  const addExpense = (event) => {
    event.preventDefault()
    const amount = Math.round(Number(amountInput) * 100)
    if (!expenseTitle.trim()) { setError('Give this expense a short name.'); return }
    if (!Number.isFinite(amount) || amount <= 0) { setError('Enter an amount greater than zero.'); return }
    if (!payerId || !people.some((person) => person.id === payerId)) { setError('Choose who paid for this expense.'); return }
    if (!splitIds.length) { setError('Choose at least one person to split with.'); return }
    setExpenses((current) => [{ id: crypto.randomUUID(), title: expenseTitle.trim(), amount, payerId, participantIds: splitIds, createdAt: Date.now() }, ...current])
    setExpenseTitle(''); setAmountInput(''); setError('')
  }

  const copySummary = async () => {
    const lines = ['🧾 *Group settle up*', '', ...settlements.map((transfer) => `${personById(transfer.from)?.name || 'Someone'} pays ${personById(transfer.to)?.name || 'someone'} ${money(transfer.amount, currency)}`)]
    if (!settlements.length) lines.push('All settled up! 🎉')
    lines.push('', `Total shared: ${money(totalSpent, currency)}`, `Expenses: ${expenses.length}`)
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true); window.setTimeout(() => setCopied(false), 2200)
    } catch { setError('Clipboard access is unavailable in this browser.') }
  }

  const resetGroup = () => { setPeople([]); setExpenses([]); setPayerId(''); setSplitIds([]); setError(''); setShowReset(false) }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#home" aria-label="Settle home"><span className="brand-icon"><WalletCards size={18} strokeWidth={1.8} /></span><span>settle<span className="brand-dot">.</span></span></a>
        <div className="topbar-right"><span className="local-label"><span /> Private by design</span><div className="currency-select"><span>{CURRENCIES[currency].symbol}</span><select value={currency} aria-label="Currency" onChange={(event) => setCurrency(event.target.value)}>{Object.entries(CURRENCIES).map(([key, value]) => <option key={key} value={key}>{key} · {value.symbol}</option>)}</select><ChevronDown size={13} /></div></div>
      </header>

      <main className="page-content" id="home">
        <section className="page-intro"><div><p className="eyebrow">LESS MATH, MORE MEMORIES</p><h1>Good times, <span>fair shares.</span></h1><p className="intro-subtitle">Keep the group tab tidy. We’ll figure out who owes who.</p></div><div className="trip-stamp"><span className="stamp-icon">✳</span><span>YOUR GROUP<br/><strong>EXPENSES</strong></span></div></section>

        <section className="summary-strip"><div className="summary-item"><span className="summary-icon people-icon"><Users size={16}/></span><div><span className="summary-label">IN THE GROUP</span><strong>{people.length} <small>{people.length === 1 ? 'person' : 'people'}</small></strong></div></div><div className="summary-separator"/><div className="summary-item"><span className="summary-icon spend-icon"><ReceiptText size={16}/></span><div><span className="summary-label">SHARED EXPENSES</span><strong>{expenses.length} <small>{expenses.length === 1 ? 'expense' : 'expenses'}</small></strong></div></div><div className="summary-separator"/><div className="summary-item"><span className="summary-icon total-icon">{CURRENCIES[currency].symbol}</span><div><span className="summary-label">TOTAL SPENT</span><strong>{money(totalSpent, currency)}</strong></div></div><button className="reset-link" onClick={() => setShowReset(true)} disabled={!people.length && !expenses.length}><RotateCcw size={13}/> Start a new group</button></section>

        <section className="workspace-grid">
          <div className="left-column">
            <section className="panel people-panel"><div className="panel-heading"><div className="panel-heading-title"><span className="step-number">01</span><div><h2>The group</h2><p>Who’s in on this?</p></div></div><span className="panel-count">{people.length}/12</span></div>
              <form className="add-person-form" onSubmit={addPerson}><div className="input-wrap"><Users size={15}/><input value={personInput} maxLength={32} onChange={(event) => { setPersonInput(event.target.value); setError('') }} placeholder="Add a name…" aria-label="Name"/><span className="input-hint">↵</span></div><button className="add-button" type="submit" disabled={!personInput.trim() || people.length >= 12}><Plus size={15}/><span>Add</span></button></form>
              {people.length > 0 ? <div className="people-list">{people.map((person, index) => { const isInExpenses = expenses.some((expense) => expense.payerId === person.id || expense.participantIds.includes(person.id)); return <div className="person-row" key={person.id}><span className="avatar" style={{ background: person.color }}>{initials(person.name)}</span><span className="person-name">{person.name}</span>{balances[person.id] > 0 ? <span className="person-balance positive">gets {money(balances[person.id], currency)}</span> : balances[person.id] < 0 ? <span className="person-balance negative">owes {money(balances[person.id], currency)}</span> : expenses.length > 0 ? <span className="person-balance even">all even</span> : <span className="person-balance muted">Person {index + 1}</span>}<button className="remove-person" title={isInExpenses ? 'Remove their expenses before removing this person' : `Remove ${person.name}`} onClick={() => removePerson(person.id)} disabled={isInExpenses} aria-label={`Remove ${person.name}`}><X size={14}/></button></div>})}</div> : <div className="empty-people"><div className="empty-illustration"><Users size={20}/><span>+</span></div><strong>Your table starts here</strong><p>Add the people sharing the bill.</p></div>}
            </section>

            <section className="panel expense-panel"><div className="panel-heading"><div className="panel-heading-title"><span className="step-number">02</span><div><h2>Add an expense</h2><p>What did someone pay for?</p></div></div><span className="receipt-doodle">✳</span></div>
              {people.length === 0 ? <div className="locked-form"><span className="lock-icon"><Users size={16}/></span>Add people to your group first, then log a shared expense.</div> : <form className="expense-form" onSubmit={addExpense}><label className="form-label">EXPENSE NAME<input value={expenseTitle} maxLength={48} onChange={(event) => { setExpenseTitle(event.target.value); setError('') }} placeholder="e.g. Dinner at Nori" /></label><div className="form-row"><label className="form-label amount-label">AMOUNT<div className="amount-input"><span>{CURRENCIES[currency].symbol}</span><input type="number" min="0.01" step="0.01" value={amountInput} onChange={(event) => { setAmountInput(event.target.value); setError('') }} placeholder="0.00" /></div></label><label className="form-label payer-label">PAID BY<div className="select-wrap"><select value={payerId} onChange={(event) => setPayerId(event.target.value)} aria-label="Who paid">{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select><ChevronDown size={14}/></div></label></div><div className="split-heading"><span className="form-label">SPLIT BETWEEN</span><button type="button" className="select-all" onClick={() => setSplitIds(splitIds.length === people.length ? [] : people.map((person) => person.id))}>{splitIds.length === people.length ? 'Clear all' : 'Select all'}</button></div><div className="split-people">{people.map((person) => <button type="button" key={person.id} onClick={() => toggleSplit(person.id)} className={`split-person ${splitIds.includes(person.id) ? 'chosen' : ''}`}><span className="avatar small-avatar" style={{ background: person.color }}>{initials(person.name)}</span><span>{person.name}</span><span className="checkbox-mark">{splitIds.includes(person.id) && <Check size={11}/>}</span></button>)}</div><div className="split-hint"><CircleHelp size={13}/> Split evenly among {splitIds.length || 'no one'}{splitIds.length > 1 ? ` · about ${money(Math.floor((Number(amountInput || 0) * 100) / splitIds.length), currency)} each` : ''}</div><button className="submit-expense" type="submit"><Plus size={16}/> Add expense</button></form>}
            </section>
          </div>

          <div className="right-column">
            <section className="panel settle-panel"><div className="panel-heading settle-heading"><div className="panel-heading-title"><span className="step-number">03</span><div><h2>Settle up</h2><p>The fewest transfers to call it even.</p></div></div><span className="settle-spark">✳</span></div>
              {settlements.length ? <><div className="transfer-list">{settlements.map((transfer, index) => <div className="transfer-row" key={`${transfer.from}-${transfer.to}-${index}`}><span className="avatar transfer-avatar" style={{ background: personById(transfer.from)?.color }}>{initials(personById(transfer.from)?.name || '?')}</span><div className="transfer-people"><strong>{personById(transfer.from)?.name}</strong><span>pays</span><strong>{personById(transfer.to)?.name}</strong></div><div className="transfer-arrow"><ArrowUpRight size={13}/></div><strong className="transfer-amount">{money(transfer.amount, currency)}</strong></div>)}</div><div className="transfer-count"><span>{settlements.length === 1 ? '1 simple transfer' : `${settlements.length} simple transfers`}</span><span>and you’re even <span className="tiny-check">✓</span></span></div><button className={`copy-button ${copied ? 'copied' : ''}`} onClick={copySummary}>{copied ? <><Check size={16}/> Copied to clipboard</> : <><Copy size={15}/> Copy summary for WhatsApp</>}</button></> : <div className="empty-settle"><div className="settle-orbit"><ArrowDownLeft size={20}/><span>✓</span></div><strong>{expenses.length ? 'Everyone is even.' : 'Your clean slate.'}</strong><p>{expenses.length ? 'No one owes anything right now. Nice!' : 'Once expenses are added, the simplest way to settle appears here.'}</p>{expenses.length > 0 && <span className="all-even-badge"><Check size={12}/> All settled up</span>}</div>}
              <div className="settle-footnote"><span className="lock-mark">✳</span> Calculated fairly, kept between you.</div>
            </section>

            <section className="panel expenses-panel"><div className="panel-heading expense-history-heading"><div className="panel-heading-title"><span className="history-icon"><ReceiptText size={16}/></span><div><h2>Recent expenses</h2><p>A running tab for the group.</p></div></div><span className="panel-count">{expenses.length}</span></div>
              {expenses.length ? <div className="expense-list">{expenses.map((expense) => <div className="expense-row" key={expense.id}><span className="expense-icon">{expense.title.toLowerCase().includes('dinner') || expense.title.toLowerCase().includes('lunch') ? '🍽' : expense.title.toLowerCase().includes('taxi') || expense.title.toLowerCase().includes('ride') ? '🚕' : '🧾'}</span><div className="expense-description"><strong>{expense.title}</strong><span>Paid by {personById(expense.payerId)?.name || 'Removed person'} · split {expense.participantIds.length} ways</span></div><strong className="expense-amount">{money(expense.amount, currency)}</strong><button className="delete-expense" onClick={() => setExpenses((current) => current.filter((item) => item.id !== expense.id))} title="Delete expense" aria-label={`Delete ${expense.title}`}><Trash2 size={14}/></button></div>)}</div> : <div className="empty-expenses"><span className="empty-receipt"><ReceiptText size={18}/></span><p>No expenses just yet.<br/>Add one above to get started.</p></div>}
            </section>

            <div className="privacy-note"><span className="privacy-lock">⌑</span><span>Your group lives in this browser.<br/><strong>Nothing leaves your device.</strong></span></div>
          </div>
        </section>

        <footer className="page-footer"><span>Good company. Clear counts.</span><span>Made for sharing the good stuff.</span></footer>
      </main>

      {error && <div className="toast" role="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss"><X size={14}/></button></div>}
      {showReset && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowReset(false) }}><section className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="reset-title"><span className="confirm-icon"><RotateCcw size={19}/></span><h2 id="reset-title">Start fresh?</h2><p>This clears the group and all {expenses.length} {expenses.length === 1 ? 'expense' : 'expenses'} saved in this browser.</p><div className="confirm-actions"><button className="cancel-button" onClick={() => setShowReset(false)}>Keep this group</button><button className="clear-button" onClick={resetGroup}>Clear group</button></div></section></div>}
    </div>
  )
}

export default App
