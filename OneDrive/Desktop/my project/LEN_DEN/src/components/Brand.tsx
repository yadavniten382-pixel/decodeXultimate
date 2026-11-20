import { Link } from 'react-router-dom'

type BrandProps = {
  compact?: boolean
  onClick?: () => void
  homeTo?: string
}

export function Brand({ compact = false, onClick, homeTo = '/' }: BrandProps) {
  return (
    <Link aria-label="LEN_DEN home" className={`brand${compact ? ' brand--compact' : ''}`} onClick={onClick} to={homeTo}>
      <img alt="LEN_DEN" className="brand__logo" src="/lenden-logo.png" />
    </Link>
  )
}
