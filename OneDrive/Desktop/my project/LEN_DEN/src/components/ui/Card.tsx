import type { HTMLAttributes, ReactNode } from 'react'

type CardProps = HTMLAttributes<HTMLElement> & {
  children: ReactNode
  as?: 'article' | 'section' | 'div'
}

export function Card({ as: Element = 'section', className = '', ...props }: CardProps) {
  return <Element className={`card ${className}`.trim()} {...props} />
}
