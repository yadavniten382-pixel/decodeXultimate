import { ArrowRight, LockKeyhole } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'

type AccountDataPlaceholderProps = {
  title: string
  description: string
}

export function AccountDataPlaceholder({ title, description }: AccountDataPlaceholderProps) {
  return (
    <Card className="account-placeholder">
      <span className="account-placeholder__icon"><LockKeyhole size={20} /></span>
      <h2>{title}</h2>
      <p>{description}</p>
      <Link to="/demo">Explore the separate demo <ArrowRight size={15} /></Link>
    </Card>
  )
}
