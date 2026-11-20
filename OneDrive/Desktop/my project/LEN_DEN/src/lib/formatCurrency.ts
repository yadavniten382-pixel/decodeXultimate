const englishNumber = new Intl.NumberFormat('en-NP', {
  maximumFractionDigits: 2,
})

export function formatCurrency(amount: number) {
  return `रु ${englishNumber.format(amount)}`
}
